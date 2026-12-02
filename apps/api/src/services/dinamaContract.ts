/**
 * Contrato con la API de Dinama (notifyBatch, respuesta y receipt), según la documentación pública
 * de la colección de Postman "API de integración Dinama/Mobisa" (leída el 2026-12-02).
 *
 * - Petición: POST /services/messages?countryCod=ve&messageFormat=json con x-api-key; `messages` es una lista de
 *   { recipient, message, messageId }; hasta 10.000 mensajes y 6 MB por llamada.
 * - Respuesta: { type: 'ack', errorCode, errorDescription }; 0 = procesada.
 *   Códigos: 1 serviceSID inválido, 2 no autorizado, 3 timeout en la transacción,
 *   4 información incompleta, 100 JSON inválido, 101 error general.
 * - Aviso de entrega (receipt): { type, serviceSID, recipient, messageId, statusCode, statusDescription };
 *   10 = recibido por el usuario, 100 = no despachado. Se contesta con un ack.
 *
 * ⚠️ SUPUESTO: `recipient` va como 58412XXXXXXX (internacional, sin "+"), tal como normalizamos el teléfono.
 * Si Dinama lo exige distinto, se cambia solo aquí y en el simulador (apps/dinama-sim/src/contract.ts).
 */

export interface OutgoingMessage {
  messageId: string;
  phone: string;
  text: string;
}

export const BATCH_PATH = '/services/messages?countryCod=ve&messageFormat=json';

/** Cuerpo de una llamada notifyBatch. No se usa `sendDate`: agendamos nosotros (plan, RF-28). */
export function buildBatchBody(serviceSid: string, batch: readonly OutgoingMessage[]) {
  return {
    type: 'notifyBatch',
    serviceSID: serviceSid,
    requestDeliveryStatus: true,
    allowConcat: true,
    messages: batch.map(toWire),
  };
}

const toWire = (m: OutgoingMessage) => ({
  recipient: m.phone,
  message: m.text,
  messageId: m.messageId,
});

/** Bytes de un mensaje dentro del JSON, con su coma, para respetar los 6 MB por llamada. */
export function messageBytes(m: OutgoingMessage): number {
  return Buffer.byteLength(JSON.stringify(toWire(m))) + 1;
}

/** Respuesta de Dinama (y la que damos al webhook): errorCode 0 es procesada; otro número es fallida (RF-30a). */
export const ACK_OK = { type: 'ack', errorCode: 0, errorDescription: 'OK' } as const;

export function parseAck(
  body: unknown,
): { ok: true } | { ok: false; errorCode: number; description: string } {
  const b = body as { errorCode?: unknown; errorDescription?: unknown } | null;
  if (b?.errorCode === 0 || b?.errorCode === '0') return { ok: true };
  const n = Number(b?.errorCode);
  return {
    ok: false,
    errorCode: Number.isFinite(n) ? n : -1,
    description: typeof b?.errorDescription === 'string' ? b.errorDescription : '',
  };
}

export interface Receipt {
  messageId: string;
  statusCode: number;
  serviceSid: string | null;
}

/** Aviso de entrega (DLR): statusCode 10 = entregado; 100 u otro = no entregado (RF-32a, 32b). */
export function parseReceipt(body: unknown): Receipt | null {
  const b = body as { messageId?: unknown; statusCode?: unknown; serviceSID?: unknown } | null;
  if (!b || typeof b.messageId !== 'string' || b.messageId === '') return null;
  const statusCode = Number(b.statusCode);
  if (!Number.isFinite(statusCode)) return null;
  return {
    messageId: b.messageId,
    statusCode,
    serviceSid: typeof b.serviceSID === 'string' ? b.serviceSID : null,
  };
}

/**
 * Consulta de bajas (opt-out), sección 8 de la documentación pública: { type: 'getOptOut', serviceSID,
 * startDate, endDate } con fechas yyyymmddHHMMss y un rango máximo de 15 días; responde
 * { type: 'getOptOutResp', optOuts: [{ user, optOutDate, message }], total, errorCode, errorDescription }
 * con hasta 15.000 usuarios por llamada.
 *
 * ⚠️ SUPUESTOS sin confirmar con una llamada real: la documentación no indica el método HTTP ni el host de este
 * endpoint (se usa POST a /services/messages/getOptOut, igual que el envío) ni la zona horaria de las fechas
 * (se usa la hora de Venezuela, UTC-4). Si Dinama dice otra cosa, se cambia solo aquí y en el simulador.
 */
export const OPTOUT_PATH = '/services/messages/getOptOut?countryCod=ve';

const VE_OFFSET_MS = -4 * 60 * 60 * 1000;
const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** yyyymmddHHMMss en hora de Venezuela. */
export function formatDinamaDate(d: Date): string {
  const v = new Date(d.getTime() + VE_OFFSET_MS);
  return (
    `${v.getUTCFullYear()}${pad(v.getUTCMonth() + 1)}${pad(v.getUTCDate())}` +
    `${pad(v.getUTCHours())}${pad(v.getUTCMinutes())}${pad(v.getUTCSeconds())}`
  );
}

/** Lee yyyymmddHHMMss (hora de Venezuela); null si no tiene ese formato. */
export function parseDinamaDate(s: unknown): Date | null {
  const m = typeof s === 'string' ? /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(s) : null;
  if (!m) return null;
  const [y, mo, d, h, mi, se] = m.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const ms = Date.UTC(y, mo - 1, d, h, mi, se) - VE_OFFSET_MS;
  return Number.isFinite(ms) ? new Date(ms) : null;
}

export function buildOptOutBody(serviceSid: string, from: Date, to: Date) {
  return {
    type: 'getOptOut',
    serviceSID: serviceSid,
    startDate: formatDinamaDate(from),
    endDate: formatDinamaDate(to),
  };
}

export interface OptOutItem {
  /** Teléfono tal como lo entrega Dinama (formato internacional). */
  user: string;
  at: Date | null;
}

export function parseOptOutResp(
  body: unknown,
):
  | { ok: true; optOuts: OptOutItem[]; total: number }
  | { ok: false; errorCode: number; description: string } {
  const ack = parseAck(body);
  if (!ack.ok) return ack;
  const b = body as { optOuts?: unknown; total?: unknown };
  const list = Array.isArray(b.optOuts) ? b.optOuts : [];
  const optOuts = list.flatMap((o): OptOutItem[] => {
    const r = o as { user?: unknown; optOutDate?: unknown } | null;
    if (!r || (typeof r.user !== 'string' && typeof r.user !== 'number')) return [];
    return [{ user: String(r.user), at: parseDinamaDate(r.optOutDate) }];
  });
  const total = Number(b.total);
  return { ok: true, optOuts, total: Number.isFinite(total) ? total : optOuts.length };
}
