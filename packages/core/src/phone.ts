export type Operator = 'digitel' | 'movistar' | 'movilnet';

export const OPERATOR_BY_PREFIX: Record<string, Operator> = {
  '412': 'digitel',
  '422': 'digitel',
  '414': 'movistar',
  '424': 'movistar',
  '416': 'movilnet',
  '426': 'movilnet',
};

export type PhoneResult =
  | { ok: true; phone: string; operator: Operator }
  | { ok: false; reason: 'empty' | 'unreadable' | 'bad_length' | 'bad_prefix' };

/**
 * Normaliza a `58` + prefijo + 7 dígitos. Acepta 04XX…, 4XX…, 58… y +58… (RF-19).
 * Un prefijo que no sea de una operadora móvil es inválido (RF-20).
 */
export function normalizePhone(raw: unknown): PhoneResult {
  if (raw === null || raw === undefined) return { ok: false, reason: 'empty' };
  const text = typeof raw === 'number' ? String(Math.trunc(raw)) : String(raw).trim();
  if (text === '') return { ok: false, reason: 'empty' };
  // Se permiten separadores comunes; cualquier letra u otro símbolo es ilegible.
  if (!/^\+?[\d\s().-]+$/.test(text)) return { ok: false, reason: 'unreadable' };
  let digits = text.replace(/\D/g, '');
  if (digits.startsWith('58') && digits.length === 12) digits = digits.slice(2);
  else if (digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length !== 10) return { ok: false, reason: 'bad_length' };
  const operator = OPERATOR_BY_PREFIX[digits.slice(0, 3)];
  if (!operator) return { ok: false, reason: 'bad_prefix' };
  return { ok: true, phone: `58${digits}`, operator };
}
