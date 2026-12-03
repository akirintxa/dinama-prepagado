import { dec, planDebit, planRefund, round4, type Dec } from '@dinama/core';
import {
  companies,
  ledgerEntries,
  lotBalances,
  lots,
  shipmentAllocations,
  shipments,
} from '@dinama/db';
import { and, asc, eq, inArray, lt, sql } from 'drizzle-orm';
import type { AppContext } from '../context.js';
import { badRequest, conflict, forbidden, notFound } from '../errors.js';
import { audit } from './audit.js';
import type { ShipmentSummary } from './shipments.js';

/** Plazo máximo para agendar (RF-47, S17). */
export const MAX_SCHEDULE_DAYS = 30;
/** Tolerancia para fechas "ahora" que llegan con unos segundos de retraso. */
const PAST_TOLERANCE_MS = 60_000;

type Tx = Parameters<Parameters<AppContext['db']['transaction']>[0]>[0];
type DbLike = AppContext['db'] | Tx;

export interface DebitLot {
  id: number;
  unitPriceBs: string;
  balanceBs: string;
}

/** Lotes de la empresa del más antiguo al más nuevo; con `lock` bloquea sus saldos hasta cerrar la transacción. */
export async function loadDebitLots(db: DbLike, companyId: number, lock = false) {
  const q = db
    .select({ id: lots.id, unitPriceBs: lots.unitPriceBs, balanceBs: lotBalances.balanceBs })
    .from(lots)
    .innerJoin(lotBalances, eq(lotBalances.lotId, lots.id))
    .where(eq(lots.companyId, companyId))
    .orderBy(asc(lots.createdAt), asc(lots.id));
  return (lock ? q.for('update') : q) as Promise<DebitLot[]>;
}

/** Margen de sobregiro que queda: el límite menos lo que ya está en negativo (RF-27). */
export function overdraftHeadroom(limitBs: string, lotRows: readonly DebitLot[]): Dec {
  const used = lotRows.reduce((acc, l) => {
    const b = dec(l.balanceBs);
    return b.lt(0) ? acc.minus(b) : acc;
  }, dec(0));
  const left = dec(limitBs).minus(used);
  return left.gt(0) ? left : dec(0);
}

export function planForSegments(lotRows: readonly DebitLot[], segments: number, limitBs: string) {
  return planDebit(
    lotRows.map((l) => ({ id: String(l.id), balanceBs: l.balanceBs, unitPriceBs: l.unitPriceBs })),
    segments,
    { overdraftHeadroomBs: overdraftHeadroom(limitBs, lotRows) },
  );
}

/** Interpreta la fecha de agenda; sin zona horaria se toma la hora de Venezuela (UTC−4). */
export function parseSchedule(raw: string, now: Date): Date {
  const hasZone = /(Z|[+-]\d{2}:?\d{2})$/i.test(raw.trim());
  const date = new Date(hasZone ? raw.trim() : `${raw.trim()}-04:00`);
  if (Number.isNaN(date.getTime()))
    throw badRequest('La fecha de agenda no es válida', 'bad_schedule');
  if (date.getTime() < now.getTime() - PAST_TOLERANCE_MS)
    throw badRequest('La fecha de agenda ya pasó', 'schedule_in_past');
  const max = now.getTime() + MAX_SCHEDULE_DAYS * 24 * 3600 * 1000;
  if (date.getTime() > max)
    throw badRequest(
      `No se puede agendar con más de ${MAX_SCHEDULE_DAYS} días de anticipación`,
      'schedule_too_far',
    );
  return date;
}

export interface ConfirmInput {
  companyId: number;
  userId: number;
  shipmentId: number;
  includeDuplicates: boolean;
  acceptSegments: boolean;
  scheduledAt?: string;
  ip?: string;
}

/** Confirma el envío: debita FIFO por lotes y lo deja agendado (RF-25, 26, 27, 47). */
export async function confirmShipment(ctx: AppContext, input: ConfirmInput) {
  const now = ctx.now();
  const [company] = await ctx.db.select().from(companies).where(eq(companies.id, input.companyId));
  if (!company) throw notFound('Empresa no encontrada');
  if (!company.active)
    throw forbidden('La empresa está inactiva y no puede enviar mensajes', 'company_inactive');
  const when = input.scheduledAt ? parseSchedule(input.scheduledAt, now) : now;

  const result = await ctx.db.transaction(async (tx) => {
    const [shipment] = await tx
      .select()
      .from(shipments)
      .where(and(eq(shipments.id, input.shipmentId), eq(shipments.companyId, input.companyId)))
      .for('update');
    if (!shipment) throw notFound('Envío no encontrado');
    if (shipment.status !== 'ready')
      throw conflict(
        shipment.status === 'validating'
          ? 'El envío todavía se está validando'
          : 'Este envío no está listo para confirmar (ya fue confirmado, rechazado o falló)',
        'not_ready',
      );
    const summary = shipment.summary as ShipmentSummary;
    if (summary.requiresSegmentAcceptance && !input.acceptSegments)
      throw badRequest(
        'Hay mensajes de más de un segmento: debe aceptar el cobro por segmentos',
        'segments_not_accepted',
      );
    const segments =
      summary.totalSegments + (input.includeDuplicates ? summary.duplicateSegments : 0);
    if (segments <= 0) throw badRequest('No hay mensajes válidos para enviar', 'nothing_to_send');

    const lotRows = await loadDebitLots(tx, input.companyId, true);
    const plan = planForSegments(lotRows, segments, company.overdraftLimitBs);
    if (!plan.ok) {
      throw conflict('El saldo no alcanza para este envío', 'insufficient_balance', {
        shortfallSegments: plan.shortfallSegments,
        shortfallBs: plan.shortfallBs ? plan.shortfallBs.toFixed(4) : null,
      });
    }
    const lastLotId = lotRows.at(-1)!.id;
    for (const a of plan.allocations) {
      // El sobregiro se carga al último lote, que queda en negativo (RF-27).
      const lotId = a.lotId === null ? lastLotId : Number(a.lotId);
      const amount = a.amountBs.toFixed(4);
      await tx.insert(ledgerEntries).values({
        companyId: input.companyId,
        lotId,
        type: 'debit',
        amountBs: `-${amount}`,
        shipmentId: shipment.id,
        userId: input.userId,
        reason: `Envío ${shipment.externalRef}${a.lotId === null ? ' (sobregiro)' : ''}`,
      });
      await tx
        .update(lotBalances)
        .set({ balanceBs: sql`${lotBalances.balanceBs} - ${amount}` })
        .where(eq(lotBalances.lotId, lotId));
      await tx.insert(shipmentAllocations).values({
        shipmentId: shipment.id,
        lotId,
        segments: a.segments,
        unitPriceBs: a.unitPriceBs.toFixed(8),
        amountBs: amount,
      });
    }
    await tx
      .update(shipments)
      .set({
        status: 'scheduled',
        scheduledAt: when,
        includeDuplicates: input.includeDuplicates,
        billedSegments: segments,
        billedBs: plan.totalBs.toFixed(4),
        confirmedAt: now,
        confirmedBy: input.userId,
        errorMessage: null,
      })
      .where(eq(shipments.id, shipment.id));
    return { segments, totalBs: plan.totalBs.toFixed(4), overdraftBs: plan.overdraftBs.toFixed(4) };
  });

  await audit(ctx, {
    userId: input.userId,
    ip: input.ip,
    action: 'shipment.confirm',
    entity: 'shipment',
    entityId: input.shipmentId,
    data: {
      ...result,
      scheduledAt: when.toISOString(),
      includeDuplicates: input.includeDuplicates,
    },
  });
  return { shipmentId: input.shipmentId, scheduledAt: when, ...result };
}

/** Cancela un envío que aún no empezó a despacharse y devuelve todo lo debitado (RF-29). */
export async function cancelShipment(
  ctx: AppContext,
  input: { companyId: number; userId: number; shipmentId: number; ip?: string },
) {
  const now = ctx.now();
  const refunded = await ctx.db.transaction(async (tx) => {
    const [shipment] = await tx
      .select()
      .from(shipments)
      .where(and(eq(shipments.id, input.shipmentId), eq(shipments.companyId, input.companyId)))
      .for('update');
    if (!shipment) throw notFound('Envío no encontrado');
    if (shipment.status !== 'scheduled')
      throw conflict(
        shipment.status === 'processing'
          ? 'El envío ya empezó a despacharse y no se puede cancelar'
          : 'Solo se pueden cancelar envíos agendados que no han salido',
        'cannot_cancel',
      );
    const allocs = await tx
      .select()
      .from(shipmentAllocations)
      .where(eq(shipmentAllocations.shipmentId, shipment.id))
      .orderBy(asc(shipmentAllocations.id))
      .for('update');
    let total = dec(0);
    let segments = 0;
    for (const a of allocs) {
      const remaining = a.segments - a.refundedSegments;
      if (remaining <= 0) continue;
      const amount = round4(dec(a.unitPriceBs).times(remaining));
      total = total.plus(amount);
      segments += remaining;
      await tx.insert(ledgerEntries).values({
        companyId: input.companyId,
        lotId: a.lotId,
        type: 'refund',
        amountBs: amount.toFixed(4),
        shipmentId: shipment.id,
        userId: input.userId,
        reason: `Cancelación del envío ${shipment.externalRef}`,
      });
      await tx
        .update(lotBalances)
        .set({ balanceBs: sql`${lotBalances.balanceBs} + ${amount.toFixed(4)}` })
        .where(eq(lotBalances.lotId, a.lotId));
      await tx
        .update(shipmentAllocations)
        .set({ refundedSegments: a.segments })
        .where(eq(shipmentAllocations.id, a.id));
    }
    await tx
      .update(shipments)
      .set({ status: 'suspended', cancelledAt: now, cancelledBy: input.userId })
      .where(eq(shipments.id, shipment.id));
    return { segments, refundedBs: total.toFixed(4) };
  });
  await audit(ctx, {
    userId: input.userId,
    ip: input.ip,
    action: 'shipment.cancel',
    entity: 'shipment',
    entityId: input.shipmentId,
    data: refunded,
  });
  return { shipmentId: input.shipmentId, ...refunded };
}

/** El cliente descarta un envío que subió y no va a confirmar (o que falló). No hay cobro que devolver. */
export async function discardShipment(
  ctx: AppContext,
  input: { companyId: number; userId: number; shipmentId: number; ip?: string },
) {
  const [shipment] = await ctx.db
    .select()
    .from(shipments)
    .where(and(eq(shipments.id, input.shipmentId), eq(shipments.companyId, input.companyId)));
  if (!shipment) throw notFound('Envío no encontrado');
  const res = await ctx.db
    .update(shipments)
    .set({ status: 'discarded' })
    .where(
      and(
        eq(shipments.id, shipment.id),
        inArray(shipments.status, ['ready', 'failed', 'rejected']),
      ),
    );
  if (res[0].affectedRows !== 1)
    throw conflict('Solo se pueden descartar envíos que no se han confirmado', 'cannot_discard');
  await audit(ctx, {
    userId: input.userId,
    ip: input.ip,
    action: 'shipment.discard',
    entity: 'shipment',
    entityId: shipment.id,
    data: { from: shipment.status },
  });
  return { shipmentId: shipment.id };
}

/** Descarta solos los envíos "listos para confirmar" que llevan demasiado tiempo sin confirmarse. */
export async function expireStaleShipments(ctx: AppContext): Promise<number> {
  const hours = ctx.config.READY_EXPIRE_HOURS;
  if (hours <= 0) return 0;
  const cutoff = new Date(ctx.now().getTime() - hours * 3600_000);
  const res = await ctx.db
    .update(shipments)
    .set({ status: 'discarded' })
    .where(and(eq(shipments.status, 'ready'), lt(shipments.createdAt, cutoff)));
  return res[0].affectedRows;
}

/** Costo ya debitado de los envíos agendados que todavía no salieron (RF-12). */
export async function reservedBs(db: DbLike, companyId: number): Promise<string> {
  const [row] = await db
    .select({ total: sql<string>`COALESCE(SUM(${shipments.billedBs}), 0)` })
    .from(shipments)
    .where(and(eq(shipments.companyId, companyId), eq(shipments.status, 'scheduled')));
  return dec(row?.total ?? '0').toFixed(4);
}

/**
 * Devuelve el costo de `segments` mensajes no despachados, repartido entre los lotes de origen
 * (RF-30). Es idempotente: nunca devuelve más de lo debitado. Debe llamarse dentro de una transacción.
 */
export async function refundSegmentsTx(
  tx: Tx,
  shipment: { id: number; companyId: number; externalRef: string },
  segments: number,
  reason: string,
  userId: number | null,
): Promise<{ segments: number; refundedBs: string }> {
  const allocs = await tx
    .select()
    .from(shipmentAllocations)
    .where(eq(shipmentAllocations.shipmentId, shipment.id))
    .orderBy(asc(shipmentAllocations.id))
    .for('update');
  const plan = planRefund(
    allocs.map((a) => ({
      lotId: String(a.lotId),
      segments: a.segments,
      unitPriceBs: a.unitPriceBs,
      refundedSegments: a.refundedSegments,
    })),
    segments,
  );
  let total = dec(0);
  for (const e of plan.entries) {
    const a = allocs[e.index]!;
    const amount = e.amountBs.toFixed(4);
    total = total.plus(e.amountBs);
    await tx.insert(ledgerEntries).values({
      companyId: shipment.companyId,
      lotId: a.lotId,
      type: 'refund',
      amountBs: amount,
      shipmentId: shipment.id,
      userId,
      reason: `${reason} (${shipment.externalRef})`.slice(0, 255),
    });
    await tx
      .update(lotBalances)
      .set({ balanceBs: sql`${lotBalances.balanceBs} + ${amount}` })
      .where(eq(lotBalances.lotId, a.lotId));
    await tx
      .update(shipmentAllocations)
      .set({ refundedSegments: a.refundedSegments + e.segments })
      .where(eq(shipmentAllocations.id, a.id));
  }
  return { segments: plan.refundedSegments, refundedBs: total.toFixed(4) };
}
