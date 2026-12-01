import { findForbiddenPhrases } from './forbidden.js';
import { normalizePhone, type Operator } from './phone.js';
import type { ParsedShipmentFile } from './shipmentFile.js';
import { countSegments, type Encoding } from './segments.js';
import { applyTemplate } from './template.js';

export type InvalidReason =
  'empty_phone' | 'unreadable_phone' | 'bad_length' | 'bad_prefix' | 'no_message';

export interface MessageRow {
  rowNumber: number;
  phone: string;
  operator: Operator;
  text: string;
  encoding: Encoding;
  segments: number;
}

export interface InvalidRow {
  rowNumber: number;
  reason: InvalidReason;
}

export interface ForbiddenHit {
  rowNumber: number;
  phrases: string[];
}

export interface ValidationOptions {
  /** Teléfonos normalizados (58…) en la lista negra de la empresa (RF-40). */
  blacklist?: ReadonlySet<string>;
  /** Frases prohibidas activas (RF-43). */
  forbiddenPhrases?: readonly string[];
  /** Si es true, los duplicados se envían y se cobran (RF-21). */
  includeDuplicates?: boolean;
  previewSize?: number;
}

export type ValidationResult =
  | { status: 'rejected'; reason: 'forbidden_content'; hits: ForbiddenHit[] }
  | {
      status: 'ok';
      valid: MessageRow[];
      invalid: InvalidRow[];
      duplicates: MessageRow[];
      blacklisted: MessageRow[];
      totalRows: number;
      totalMessages: number;
      totalSegments: number;
      /** true si algún mensaje usa más de un segmento o UCS-2 (RF-23). */
      requiresSegmentAcceptance: boolean;
      preview: MessageRow[];
    };

const PHONE_REASON = {
  empty: 'empty_phone',
  unreadable: 'unreadable_phone',
  bad_length: 'bad_length',
  bad_prefix: 'bad_prefix',
} as const;

/**
 * Valida un envío ya leído (RF-17 a RF-23, RF-40, RF-44).
 * El contenido prohibido rechaza el archivo completo antes de cualquier otro cálculo.
 */
export function validateShipment(
  file: ParsedShipmentFile,
  options: ValidationOptions = {},
): ValidationResult {
  const { blacklist, forbiddenPhrases = [], includeDuplicates = false, previewSize = 20 } = options;

  const resolved = file.rows.map((row) => {
    const text =
      file.type === 'envio_push_simple'
        ? row.message !== ''
          ? row.message
          : file.baseMessage
        : applyTemplate(file.baseMessage, row.data);
    return { row, text };
  });

  // 1) Contenido prohibido: se revisan todos los mensajes, incluso los de filas con teléfono inválido.
  const hits: ForbiddenHit[] = [];
  for (const { row, text } of resolved) {
    if (text === '') continue;
    const phrases = findForbiddenPhrases(text, forbiddenPhrases);
    if (phrases.length > 0) hits.push({ rowNumber: row.rowNumber, phrases });
  }
  if (hits.length > 0) return { status: 'rejected', reason: 'forbidden_content', hits };

  // 2) Teléfono y mensaje, lista negra y duplicados.
  const valid: MessageRow[] = [];
  const invalid: InvalidRow[] = [];
  const duplicates: MessageRow[] = [];
  const blacklisted: MessageRow[] = [];
  const seen = new Set<string>();

  for (const { row, text } of resolved) {
    const phone = normalizePhone(row.phone);
    if (!phone.ok) {
      invalid.push({ rowNumber: row.rowNumber, reason: PHONE_REASON[phone.reason] });
      continue;
    }
    if (text === '') {
      invalid.push({ rowNumber: row.rowNumber, reason: 'no_message' });
      continue;
    }
    const info = countSegments(text);
    const message: MessageRow = {
      rowNumber: row.rowNumber,
      phone: phone.phone,
      operator: phone.operator,
      text,
      encoding: info.encoding,
      segments: info.segments,
    };
    if (blacklist?.has(phone.phone)) {
      blacklisted.push(message);
      continue;
    }
    if (seen.has(phone.phone)) {
      if (includeDuplicates) valid.push(message);
      else duplicates.push(message);
      continue;
    }
    seen.add(phone.phone);
    valid.push(message);
  }

  return {
    status: 'ok',
    valid,
    invalid,
    duplicates,
    blacklisted,
    totalRows: file.rows.length,
    totalMessages: valid.length,
    totalSegments: valid.reduce((acc, m) => acc + m.segments, 0),
    requiresSegmentAcceptance: valid.some((m) => m.segments > 1 || m.encoding === 'ucs2'),
    preview: valid.slice(0, previewSize),
  };
}
