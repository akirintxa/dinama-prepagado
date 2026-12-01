import ExcelJS from 'exceljs';

/** Construye un Excel con la misma estructura que las plantillas reales de Dinama. */
export async function buildSimple(
  rows: Array<[unknown, string?]>,
  defaultMessage = '',
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Plantilla');
  ws.getCell('A2').value = 'Versión';
  ws.getCell('B2').value = '1.0';
  ws.getCell('A3').value = 'Tipo Plantilla:';
  ws.getCell('B3').value = 'envio_push_simple';
  ws.getCell('A6').value = 'Mensaje por defecto:';
  if (defaultMessage) ws.getCell('B6').value = defaultMessage;
  ws.getCell('A7').value = 'Nro de Teléfono';
  ws.getCell('B7').value = 'Mensaje a Enviar';
  rows.forEach(([phone, msg], i) => {
    const r = 8 + i;
    if (phone !== undefined && phone !== null)
      ws.getCell(`A${r}`).value = phone as ExcelJS.CellValue;
    if (msg) ws.getCell(`B${r}`).value = msg;
  });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function buildTemplate(
  text: string,
  rows: Array<[unknown, string?, string?, string?]>,
  type = 'envio_template_simple',
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Plantilla');
  ws.getCell('B3').value = type;
  ws.getCell('A7').value = 'Mensaje a Enviar:';
  ws.getCell('B7').value = text;
  ws.getCell('A8').value = 'Nro de Teléfono';
  rows.forEach(([phone, d1, d2, d3], i) => {
    const r = 9 + i;
    if (phone !== undefined && phone !== null)
      ws.getCell(`A${r}`).value = phone as ExcelJS.CellValue;
    if (d1) ws.getCell(`B${r}`).value = d1;
    if (d2) ws.getCell(`C${r}`).value = d2;
    if (d3) ws.getCell(`D${r}`).value = d3;
  });
  return Buffer.from(await wb.xlsx.writeBuffer());
}
