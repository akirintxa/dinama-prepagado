/**
 * Contrato con la API de Dinama (notifyBatch, respuesta y receipt).
 *
 * ⚠️ SUPUESTO: los nombres de los campos (`messages`, `destination`, `text`, `errorCode`, `statusCode`)
 * son provisionales; la guía de Postman no está en el repositorio. Todo lo que depende de ellos vive
 * en este archivo y en el simulador (apps/dinama-sim/src/contract.ts), para cambiarlos en un solo lugar.
 */

export interface OutgoingMessage {
  messageId: string;
  phone: string;
  text: string;
}

export const BATCH_PATH = '/services/messages?countryCod=ve';

/** Cuerpo de una llamada notifyBatch. No se usa `sendDate`: agendamos nosotros (plan, RF-28). */
export function buildBatchBody(serviceSid: string, batch: readonly OutgoingMessage[]) {
  return {
    type: 'notifyBatch',
    serviceSID: serviceSid,
    requestDeliveryStatus: true,
    allowConcat: true,
    messages: batch.map((m) => ({ messageId: m.messageId, destination: m.phone, text: m.text })),
  };
}

/** Bytes de un mensaje dentro del JSON, con su coma, para respetar los 6 MB por llamada. */
export function messageBytes(m: OutgoingMessage): number {
  return (
    Buffer.byteLength(
      JSON.stringify({ messageId: m.messageId, destination: m.phone, text: m.text }),
    ) + 1
  );
}

/** Respuesta de la API: errorCode 0 es aceptado; cualquier otro es un error de JSON o credenciales (RF-30a). */
export function parseAck(body: unknown): { ok: true } | { ok: false; errorCode: number } {
  const code = (body as { errorCode?: unknown } | null)?.errorCode;
  if (code === 0 || code === '0') return { ok: true };
  const n = Number(code);
  return { ok: false, errorCode: Number.isFinite(n) ? n : -1 };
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
