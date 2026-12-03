import { and, asc, eq, gt, inArray, isNull, lte } from 'drizzle-orm';
import { companies, messages, optoutNumbers, shipments, uploadRows } from '@dinama/db';
import type { AppContext } from '../context.js';
import { decryptSecret } from '../crypto.js';
import { MAX_BLOCK_MESSAGES, sendBatch, splitBlocks } from './dinamaClient.js';
import type { OutgoingMessage } from './dinamaContract.js';
import { audit } from './audit.js';
import { expireStaleShipments, refundSegmentsTx } from './shipmentBilling.js';

type ShipmentRow = typeof shipments.$inferSelect;

const MAX_ATTEMPTS = 3;
const BLACKLISTED_DETAIL = 'En lista negra al despachar';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function retryDelays(ctx: AppContext): number[] {
  return ctx.config.DISPATCH_RETRY_DELAYS_MS.split(',')
    .map((n) => Number(n.trim()))
    .filter((n) => Number.isFinite(n) && n >= 0);
}

/** Teléfonos de la lista dada que hoy están en la lista negra de la empresa (T52). */
async function blacklistedPhones(
  ctx: AppContext,
  companyId: number,
  phones: string[],
): Promise<Set<string>> {
  const out = new Set<string>();
  for (let i = 0; i < phones.length; i += 1000) {
    const found = await ctx.db
      .select({ phone: optoutNumbers.phone })
      .from(optoutNumbers)
      .where(
        and(
          eq(optoutNumbers.companyId, companyId),
          isNull(optoutNumbers.removedAt),
          inArray(optoutNumbers.phone, phones.slice(i, i + 1000)),
        ),
      );
    for (const f of found) out.add(f.phone);
  }
  return out;
}

/** Un mensaje por fila: el messageId es único y estable, así un reintento reutiliza el mismo (plan, idempotencia). */
export const messageIdOf = (shipmentId: number, rowNumber: number) =>
  `S${shipmentId}-R${rowNumber}`;

/**
 * Planificador (RF-28): pasa a "en proceso" los envíos agendados cuya hora ya llegó y los despacha.
 * El cambio de estado es atómico, así dos pasadas simultáneas no despachan el mismo envío dos veces.
 */
export async function runSchedulerTick(ctx: AppContext): Promise<number> {
  await expireStaleShipments(ctx);
  const due = await ctx.db
    .select({ id: shipments.id })
    .from(shipments)
    .where(and(eq(shipments.status, 'scheduled'), lte(shipments.scheduledAt, ctx.now())))
    .orderBy(asc(shipments.scheduledAt), asc(shipments.id))
    .limit(20);
  let started = 0;
  for (const { id } of due) {
    const [res] = await ctx.db
      .update(shipments)
      .set({ status: 'processing' })
      .where(and(eq(shipments.id, id), eq(shipments.status, 'scheduled')));
    if (res.affectedRows !== 1) continue;
    started += 1;
    try {
      await dispatchShipment(ctx, id);
    } catch (err) {
      ctx.logError?.(err, `Falló el despacho del envío ${id}`);
    }
  }
  return started;
}

/** Despacha un envío que ya está "en proceso": bloques, reintentos, reverso y estado final (RF-28, 30, 30a). */
export async function dispatchShipment(ctx: AppContext, shipmentId: number): Promise<void> {
  const [shipment] = await ctx.db.select().from(shipments).where(eq(shipments.id, shipmentId));
  if (!shipment || shipment.status !== 'processing') return;
  const [company] = await ctx.db
    .select()
    .from(companies)
    .where(eq(companies.id, shipment.companyId));
  if (!company) return;

  let apiKey = '';
  let keyProblem = 'La empresa no tiene API key de Dinama';
  try {
    apiKey = company.apiKeyEnc
      ? decryptSecret(company.apiKeyEnc, ctx.config.SECRET_ENCRYPTION_KEY)
      : '';
  } catch (err) {
    // La llave guardada no se puede leer (p. ej. cambió SECRET_ENCRYPTION_KEY): se distingue de "sin API key".
    keyProblem = 'No se pudo leer la API key de la empresa; vuelva a cargarla en su ficha';
    ctx.logError?.(err, `No se pudo descifrar la API key de la empresa ${company.id}`);
  }

  const states = shipment.includeDuplicates
    ? (['valid', 'duplicate'] as const)
    : (['valid'] as const);
  const failures: Array<{
    blockNo: number;
    messages: number;
    detail: string;
    diagnostic?: string;
  }> = [];
  let blockNo = 0;
  let sentMessages = 0;
  let blockedMessages = 0;
  let lastId = 0;

  for (;;) {
    const rows = await ctx.db
      .select()
      .from(uploadRows)
      .where(
        and(
          eq(uploadRows.shipmentId, shipmentId),
          inArray(uploadRows.state, [...states]),
          gt(uploadRows.id, lastId),
        ),
      )
      .orderBy(asc(uploadRows.id))
      .limit(MAX_BLOCK_MESSAGES);
    if (rows.length === 0) break;
    lastId = rows[rows.length - 1]!.id;

    // Si el envío se retoma tras una caída, lo que ya se registró no se vuelve a mandar.
    const ids = rows.map((r) => messageIdOf(shipmentId, r.rowNumber));
    const existing = new Set(
      (
        await ctx.db
          .select({ messageId: messages.messageId })
          .from(messages)
          .where(and(eq(messages.shipmentId, shipmentId), inArray(messages.messageId, ids)))
      ).map((m) => m.messageId),
    );
    const notRecorded = rows.filter((r) => !existing.has(messageIdOf(shipmentId, r.rowNumber)));
    // Entre confirmar y despachar pueden pasar hasta 30 días: se revisa la lista negra otra vez (T52, RF-40).
    const blockedNow = await blacklistedPhones(
      ctx,
      shipment.companyId,
      notRecorded.map((r) => r.phone!),
    );
    const skipped = notRecorded.filter((r) => blockedNow.has(r.phone!));
    const fresh = notRecorded.filter((r) => !blockedNow.has(r.phone!));
    if (skipped.length > 0) {
      const skippedSegments = skipped.reduce((acc, r) => acc + r.segments!, 0);
      // Se registran y se devuelve su costo en una sola transacción, así una caída no pierde el reverso.
      await ctx.db.transaction(async (tx) => {
        for (let i = 0; i < skipped.length; i += 1000) {
          await tx.insert(messages).values(
            skipped.slice(i, i + 1000).map((r) => ({
              shipmentId,
              companyId: shipment.companyId,
              rowNumber: r.rowNumber,
              messageId: messageIdOf(shipmentId, r.rowNumber),
              phone: r.phone!,
              operator: r.operator!,
              text: r.text!,
              segments: r.segments!,
              status: 'error' as const,
              detail: BLACKLISTED_DETAIL,
            })),
          );
        }
        await refundSegmentsTx(
          tx,
          shipment,
          skippedSegments,
          'Reverso por número en lista negra al despachar',
          null,
        );
      });
      blockedMessages += skipped.length;
    }
    const byMessageId = new Map(fresh.map((r) => [messageIdOf(shipmentId, r.rowNumber), r]));
    const outgoing: OutgoingMessage[] = fresh.map((r) => ({
      messageId: messageIdOf(shipmentId, r.rowNumber),
      phone: r.phone!,
      text: r.text!,
    }));

    for (const block of splitBlocks(outgoing)) {
      blockNo += 1;
      const no = blockNo;
      for (let i = 0; i < block.length; i += 1000) {
        await ctx.db.insert(messages).values(
          block.slice(i, i + 1000).map((m) => {
            const r = byMessageId.get(m.messageId)!;
            return {
              shipmentId,
              companyId: shipment.companyId,
              rowNumber: r.rowNumber,
              messageId: m.messageId,
              phone: r.phone!,
              operator: r.operator!,
              text: r.text!,
              segments: r.segments!,
              blockNo: no,
            };
          }),
        );
      }
      const result = await sendWithRetries(
        ctx,
        { apiKey, serviceSid: company.serviceSid, keyProblem },
        block,
      );
      const blockIds = block.map((m) => m.messageId);
      if (result.ok) {
        await markBlock(ctx, shipmentId, blockIds, { status: 'sent', sentAt: ctx.now() });
        sentMessages += block.length;
      } else {
        const segments = block.reduce((acc, m) => acc + byMessageId.get(m.messageId)!.segments!, 0);
        // messages.detail es varchar(200): se recorta para que el update nunca falle y deje el envío colgado.
        await markBlock(ctx, shipmentId, blockIds, {
          status: 'error',
          detail: result.detail.slice(0, 200),
        });
        await ctx.db.transaction((tx) =>
          refundSegmentsTx(tx, shipment, segments, 'Reverso por error de despacho', null),
        );
        if (result.diagnostic)
          ctx.logError?.(
            new Error(`${result.detail}: ${result.diagnostic}`),
            `Dinama rechazó el bloque ${no} del envío ${shipment.externalRef}`,
          );
        failures.push({
          blockNo: no,
          messages: block.length,
          detail: result.detail,
          diagnostic: result.diagnostic,
        });
      }
    }
  }

  await finishShipment(ctx, shipment, { sentMessages, blockedMessages, failures });
}

async function sendWithRetries(
  ctx: AppContext,
  creds: { apiKey: string; serviceSid: string; keyProblem: string },
  block: OutgoingMessage[],
): Promise<{ ok: true } | { ok: false; detail: string; diagnostic?: string }> {
  if (creds.apiKey === '') return { ok: false, detail: creds.keyProblem };
  const delays = retryDelays(ctx);
  let detail = '';
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const res = await sendBatch(
      {
        baseUrl: ctx.config.DINAMA_API_URL,
        apiKey: creds.apiKey,
        serviceSid: creds.serviceSid,
        timeoutMs: ctx.config.DINAMA_TIMEOUT_MS,
      },
      block,
    );
    if (res.kind === 'ok') return { ok: true };
    detail = res.detail;
    // Un error de la API (JSON o credenciales) no se reintenta; solo la falta de respuesta (RF-30, 30a).
    if (res.kind === 'api_error') return { ok: false, detail, diagnostic: res.diagnostic };
    if (attempt < MAX_ATTEMPTS) await sleep(delays[attempt - 1] ?? delays.at(-1) ?? 0);
  }
  return { ok: false, detail: `Sin respuesta de Dinama tras ${MAX_ATTEMPTS} intentos (${detail})` };
}

async function markBlock(
  ctx: AppContext,
  shipmentId: number,
  messageIds: string[],
  set: Partial<typeof messages.$inferInsert>,
) {
  for (let i = 0; i < messageIds.length; i += 1000) {
    await ctx.db
      .update(messages)
      .set(set)
      .where(
        and(
          eq(messages.shipmentId, shipmentId),
          inArray(messages.messageId, messageIds.slice(i, i + 1000)),
        ),
      );
  }
}

async function finishShipment(
  ctx: AppContext,
  shipment: ShipmentRow,
  r: {
    sentMessages: number;
    blockedMessages: number;
    failures: Array<{ blockNo: number; messages: number; detail: string; diagnostic?: string }>;
  },
) {
  const failedMessages = r.failures.reduce((acc, f) => acc + f.messages, 0);
  const allFailed = r.sentMessages === 0 && failedMessages > 0;
  // Si todo falló queda "failed" con motivo de despacho; si fue parcial, "sent" y el motivo explica qué faltó.
  const status = allFailed ? 'failed' : 'sent';
  const reasons: string[] = [];
  if (failedMessages > 0)
    reasons.push(
      `Error de despacho: ${failedMessages} ${failedMessages === 1 ? 'mensaje no salió' : 'mensajes no salieron'} y su costo fue devuelto. ${r.failures[0]!.detail}`,
    );
  if (r.blockedMessages > 0)
    reasons.push(
      `${r.blockedMessages} ${r.blockedMessages === 1 ? 'mensaje no salió porque su número pidió' : 'mensajes no salieron porque sus números pidieron'} no recibir mensajes (lista negra); su costo fue devuelto.`,
    );
  const errorMessage = reasons.length === 0 ? null : reasons.join(' ').slice(0, 500);
  await ctx.db.update(shipments).set({ status, errorMessage }).where(eq(shipments.id, shipment.id));
  await audit(ctx, {
    action: 'shipment.dispatched',
    entity: 'shipment',
    entityId: shipment.id,
    data: {
      sent: r.sentMessages,
      failed: failedMessages,
      blacklisted: r.blockedMessages,
      blocksFailed: r.failures.length,
    },
  });
  if (r.failures.length === 0) return;
  try {
    await ctx.mailer.send({
      to: ctx.config.SUPPORT_EMAIL,
      subject: `Error de despacho del envío ${shipment.externalRef}`,
      text:
        `Envío ${shipment.externalRef} (empresa ${shipment.companyId}): ${failedMessages} ${failedMessages === 1 ? 'mensaje no salió' : 'mensajes no salieron'} y se devolvió su costo.\n` +
        r.failures
          .map(
            (f) =>
              `  Bloque ${f.blockNo}: ${f.messages} ${f.messages === 1 ? 'mensaje' : 'mensajes'}. ${f.detail}${f.diagnostic ? ` — respuesta: ${f.diagnostic}` : ''}`,
          )
          .join('\n') +
        '\n',
    });
  } catch (err) {
    ctx.logError?.(err, 'No se pudo enviar la alerta de error de despacho');
  }
}

/** Aviso de entrega (RF-32a, 32b): solo cambia mensajes en "Enviado"; uno repetido o tardío no toca estados finales. */
export async function applyReceipt(
  ctx: AppContext,
  receipt: { messageId: string; statusCode: number },
  companyId: number,
): Promise<'updated' | 'ignored'> {
  const next = receipt.statusCode === 10 ? 'confirmed' : 'error';
  const [res] = await ctx.db
    .update(messages)
    .set({ status: next, detail: `DLR ${receipt.statusCode}` })
    .where(
      and(
        eq(messages.messageId, receipt.messageId),
        eq(messages.companyId, companyId),
        eq(messages.status, 'sent'),
      ),
    );
  return res.affectedRows === 1 ? 'updated' : 'ignored';
}
