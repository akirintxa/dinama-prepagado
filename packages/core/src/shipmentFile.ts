import { Readable } from 'node:stream';
import ExcelJS from 'exceljs';

export type TemplateType = 'envio_push_simple' | 'envio_template_simple';

export interface ParsedRow {
  /** Número de fila en el Excel (base 1). */
  rowNumber: number;
  phone: unknown;
  /** Mensaje propio de la fila (plantilla simple), ya sin espacios sobrantes. */
  message: string;
  /** Datos #dato1# a #dato3# (plantilla template). */
  data: [string, string, string];
}

export interface ParsedShipmentFile {
  type: TemplateType;
  /** Mensaje por defecto (simple) o texto con #datoN# (template). */
  baseMessage: string;
  rows: ParsedRow[];
}

export class TemplateError extends Error {}

// Estructura real de las plantillas de Dinama.
const TYPE_CELL = { row: 3, col: 2 };
const LAYOUT = {
  envio_push_simple: { baseRow: 6, firstDataRow: 8 },
  envio_template_simple: { baseRow: 7, firstDataRow: 9 },
} as const;

function cellText(value: ExcelJS.CellValue | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') {
    if ('richText' in value) return value.richText.map((r) => r.text).join('');
    if ('result' in value) return cellText(value.result as ExcelJS.CellValue);
    if ('text' in value) return String(value.text);
  }
  return '';
}

/** El teléfono puede venir como número; se conserva el valor original para normalizarlo después. */
function cellPhone(value: ExcelJS.CellValue | undefined): unknown {
  if (typeof value === 'number') return value;
  const text = cellText(value).trim();
  return text === '' ? null : text;
}

/**
 * Lee una plantilla Excel de Dinama en streaming (RF-16 a RF-18).
 * Solo se aceptan archivos Excel; el tipo se identifica por la celda B3.
 */
export async function parseShipmentFile(input: Buffer | Readable): Promise<ParsedShipmentFile> {
  const stream = Buffer.isBuffer(input) ? Readable.from([input]) : input;
  const reader = new ExcelJS.stream.xlsx.WorkbookReader(stream, {
    sharedStrings: 'cache',
    hyperlinks: 'ignore',
    styles: 'ignore',
    worksheets: 'emit',
  });

  let type: TemplateType | null = null;
  let baseMessage = '';
  const rows: ParsedRow[] = [];
  let sheetIndex = 0;

  try {
    for await (const sheet of reader) {
      sheetIndex += 1;
      if (sheetIndex > 1) break; // solo la primera hoja
      for await (const row of sheet) {
        const n = row.number;
        const value = (col: number) =>
          (row.getCell(col).value ?? undefined) as ExcelJS.CellValue | undefined;
        if (n === TYPE_CELL.row) {
          const raw = cellText(value(TYPE_CELL.col)).trim();
          if (raw !== 'envio_push_simple' && raw !== 'envio_template_simple') {
            throw new TemplateError(
              `Tipo de plantilla desconocido: "${raw}". Use la plantilla de Dinama.`,
            );
          }
          type = raw;
          continue;
        }
        if (type === null) {
          if (n > TYPE_CELL.row)
            throw new TemplateError('No se encontró el tipo de plantilla (celda B3).');
          continue;
        }
        const layout = LAYOUT[type];
        if (n === layout.baseRow) {
          baseMessage = cellText(value(2)).trim();
          continue;
        }
        if (n < layout.firstDataRow) continue;
        const phone = cellPhone(value(1));
        const message = type === 'envio_push_simple' ? cellText(value(2)).trim() : '';
        const data: [string, string, string] =
          type === 'envio_template_simple'
            ? [cellText(value(2)).trim(), cellText(value(3)).trim(), cellText(value(4)).trim()]
            : ['', '', ''];
        const empty = phone === null && message === '' && data.every((d) => d === '');
        if (empty) continue; // filas en blanco (la plantilla trae fórmulas hasta abajo)
        rows.push({ rowNumber: n, phone, message, data });
      }
    }
  } catch (err) {
    if (err instanceof TemplateError) throw err;
    throw new TemplateError('El archivo no es un Excel (.xlsx) válido.');
  }
  if (type === null) throw new TemplateError('No se encontró el tipo de plantilla (celda B3).');
  return { type, baseMessage, rows };
}
