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
