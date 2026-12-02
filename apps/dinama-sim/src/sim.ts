import Fastify, { type FastifyInstance } from 'fastify';
import { ack, type SimBatchBody } from './contract.js';

export interface SimBehavior {
  /** normal: acepta; drop: corta la conexión sin responder; api_error: responde errorCode≠0; gateway_error: responde 503. */
  mode: 'normal' | 'drop' | 'api_error' | 'gateway_error';
  /** API key aceptada; vacío acepta cualquiera. */
  apiKey: string;
  /** Demora antes de mandar los avisos de entrega (ms); null = no los manda. */
  dlrDelayMs: number | null;
  /** Fracción de mensajes que terminan con DLR 100 (no entregado). */
  errorRate: number;
  /** URL del webhook de la empresa que recibe los DLR. */
  callbackUrl: string;
  /** Veces que se atendió una llamada con cada modo, para que las pruebas verifiquen los reintentos. */
  hits: number;
  /** Bajas (opt-out) que devuelve getOptOut. */
  optOuts: Array<{ user: string; optOutDate: string; message: string }>;
}

export interface Sim {
  app: FastifyInstance;
  behavior: SimBehavior;
  /** Lotes recibidos (solo los aceptados). */
  received: Array<{ serviceSID?: string; messageIds: string[]; recipients: string[] }>;
}

export function defaultBehavior(env: NodeJS.ProcessEnv = process.env): SimBehavior {
  return {
    mode: 'normal',
    apiKey: env.SIM_API_KEY ?? '',
    dlrDelayMs: env.SIM_DLR_DELAY_MS === undefined ? 2000 : Number(env.SIM_DLR_DELAY_MS),
    errorRate: Number(env.SIM_ERROR_RATE ?? 0.05),
    callbackUrl: env.SIM_CALLBACK_URL ?? '',
    hits: 0,
    optOuts: [],
  };
}

/** Simulador de la API de Dinama: acepta notifyBatch y manda los DLR (10 entregado, 100 no entregado) al webhook. */
export function buildSim(initial: Partial<SimBehavior> = {}): Sim {
  const behavior: SimBehavior = { ...defaultBehavior(), ...initial };
  const received: Sim['received'] = [];
  const app = Fastify({ logger: false, bodyLimit: 16 * 1024 * 1024 });

  app.get('/health', async () => ({ status: 'ok' }));

  app.post('/services/messages', async (req, reply) => {
    behavior.hits += 1;
    if (behavior.mode === 'drop') {
      req.raw.socket.destroy();
      return reply;
    }
    if (behavior.mode === 'gateway_error') return reply.status(503).send({ error: 'unavailable' });
    if (behavior.apiKey && req.headers['x-api-key'] !== behavior.apiKey)
      return reply.status(401).send(ack(2, 'No autorizado'));
    const body = req.body as SimBatchBody;
    if (behavior.mode === 'api_error' || !Array.isArray(body?.messages))
      return reply.status(200).send(ack(100, 'Formato JSON inválido'));
    if (body.messages.length > 10_000)
      return reply.status(200).send(ack(101, 'Demasiados mensajes'));

    received.push({
      serviceSID: body.serviceSID,
      messageIds: body.messages.map((m) => m.messageId ?? ''),
      recipients: body.messages.map((m) => m.recipient),
    });
    if (behavior.dlrDelayMs !== null && behavior.callbackUrl) {
      const items = body.messages
        .filter((m) => m.messageId)
        .map((m) => ({ messageId: m.messageId!, recipient: m.recipient }));
      const serviceSID = body.serviceSID;
      setTimeout(() => {
        for (const { messageId, recipient } of items) {
          const statusCode = Math.random() < behavior.errorRate ? 100 : 10;
          void fetch(behavior.callbackUrl, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              type: 'receipt',
              serviceSID,
              recipient,
              messageId,
              statusCode,
              statusDescription: statusCode === 10 ? 'Mensaje recibido' : 'Mensaje no despachado',
            }),
          }).catch(() => undefined);
        }
      }, behavior.dlrDelayMs!);
    }
    return ack(0, 'OK');
  });

  // Consulta de bajas (opt-out): devuelve la lista configurada, con el mismo formato que la documentación.
  app.post('/services/messages/getOptOut', async (req, reply) => {
    behavior.hits += 1;
    if (behavior.mode === 'gateway_error') return reply.status(503).send({ error: 'unavailable' });
    if (behavior.apiKey && req.headers['x-api-key'] !== behavior.apiKey)
      return reply.status(401).send(ack(2, 'No autorizado'));
    const body = req.body as { serviceSID?: string; startDate?: string; endDate?: string } | null;
    if (behavior.mode === 'api_error' || !body?.startDate || !body?.endDate)
      return reply
        .status(200)
        .send({ ...ack(4, 'La información está incompleta'), type: 'getOptOutResp' });
    return {
      type: 'getOptOutResp',
      serviceSID: body.serviceSID,
      optOuts: behavior.optOuts,
      total: behavior.optOuts.length,
      errorCode: 0,
      errorDescription: 'OK',
    };
  });

  return { app, behavior, received };
}
