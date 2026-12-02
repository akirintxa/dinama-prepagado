import { badRequest } from '../errors.js';
import {
  BATCH_PATH,
  buildBatchBody,
  messageBytes,
  parseAck,
  type OutgoingMessage,
} from './dinamaContract.js';

/** Límites de una llamada notifyBatch (RF-28). El margen cubre el resto del JSON. */
export const MAX_BLOCK_MESSAGES = 10_000;
export const MAX_BLOCK_BYTES = 6 * 1024 * 1024 - 2048;

/** Parte los mensajes en bloques de hasta 10.000 y 6 MB. Un mensaje que solo no cabe es un error de datos. */
export function splitBlocks(
  messages: readonly OutgoingMessage[],
  maxMessages = MAX_BLOCK_MESSAGES,
  maxBytes = MAX_BLOCK_BYTES,
): OutgoingMessage[][] {
  const blocks: OutgoingMessage[][] = [];
  let current: OutgoingMessage[] = [];
  let bytes = 0;
  for (const m of messages) {
    const size = messageBytes(m);
    if (size > maxBytes)
      throw badRequest('Un mensaje es demasiado grande para enviarse', 'message_too_big');
    if (current.length >= maxMessages || bytes + size > maxBytes) {
      blocks.push(current);
      current = [];
      bytes = 0;
    }
    current.push(m);
    bytes += size;
  }
  if (current.length > 0) blocks.push(current);
  return blocks;
}

export type SendResult =
  | { kind: 'ok' }
  /** Dinama respondió con error (JSON o credenciales): no se reintenta (RF-30a). */
  | { kind: 'api_error'; detail: string }
  /** Sin respuesta (red, tiempo agotado o 5xx de pasarela): se reintenta (RF-30). */
  | { kind: 'no_response'; detail: string };

export async function sendBatch(
  opts: { baseUrl: string; apiKey: string; serviceSid: string; timeoutMs: number },
  batch: readonly OutgoingMessage[],
): Promise<SendResult> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs);
  try {
    const res = await fetch(`${opts.baseUrl.replace(/\/$/, '')}${BATCH_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': opts.apiKey },
      body: JSON.stringify(buildBatchBody(opts.serviceSid, batch)),
      signal: ctrl.signal,
    });
    if ([502, 503, 504].includes(res.status))
      return { kind: 'no_response', detail: `Dinama respondió ${res.status}` };
    const text = await res.text().catch(() => '');
    let body: unknown = null;
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
    if (!res.ok) {
      // Se anexa un extracto de la respuesta para poder diagnosticar (credenciales, IP no permitida, etc.).
      const excerpt = text.replace(/\s+/g, ' ').trim().slice(0, 200);
      return {
        kind: 'api_error',
        detail: `Dinama respondió ${res.status}${excerpt ? `: ${excerpt}` : ''}`,
      };
    }
    const ack = parseAck(body);
    return ack.ok
      ? { kind: 'ok' }
      : {
          kind: 'api_error',
          detail: `errorCode ${ack.errorCode}${ack.description ? `: ${ack.description}` : ''}`,
        };
  } catch (err) {
    const aborted = (err as { name?: string }).name === 'AbortError';
    return {
      kind: 'no_response',
      detail: aborted ? 'Tiempo de espera agotado' : 'Sin conexión con Dinama',
    };
  } finally {
    clearTimeout(timer);
  }
}
