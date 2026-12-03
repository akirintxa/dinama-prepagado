import {
  availableSms,
  dec,
  floor8,
  fmt4,
  fmt8,
  pickBcvRate,
  round4,
  sum,
  type DateKey,
} from '@dinama/core';
import { companies, ledgerEntries, lotBalances, lots, products } from '@dinama/db';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import type { AppContext } from '../context.js';
import { badRequest, conflict, notFound } from '../errors.js';
import { audit } from './audit.js';
import { loadRateMap, today } from './bcv.js';
import { reservedBs } from './shipmentBilling.js';

export interface BalanceView {
  rechargedBs: string;
  consumedBs: string;
  /** Costo de envíos agendados que aún no salieron (llega con la rebanada B). */
  reservedBs: string;
  availableBs: string;
  availableSms: number;
  lots: Array<{
    id: number;
    productName: string;
    balanceBs: string;
    unitPriceBs: string;
    createdAt: Date;
  }>;
}

/** Saldo de una empresa (RF-12): lo recargado, lo consumido y lo disponible, en Bs y en SMS estimados. */
export async function companyBalance(
  ctx: Pick<AppContext, 'db'>,
  companyId: number,
): Promise<BalanceView> {
  const rows = await ctx.db
    .select({
      id: lots.id,
      productName: lots.productName,
      unitPriceBs: lots.unitPriceBs,
      createdAt: lots.createdAt,
      balanceBs: lotBalances.balanceBs,
    })
    .from(lots)
    .innerJoin(lotBalances, eq(lotBalances.lotId, lots.id))
    .where(eq(lots.companyId, companyId))
    .orderBy(lots.createdAt, lots.id);
  const [recharged] = await ctx.db
    .select({ total: sql<string>`COALESCE(SUM(${ledgerEntries.amountBs}), 0)` })
    .from(ledgerEntries)
    .where(and(eq(ledgerEntries.companyId, companyId), eq(ledgerEntries.type, 'recharge')));
  const reserved = dec(await reservedBs(ctx.db, companyId));
  const availableBs = sum(rows.map((r) => r.balanceBs));
  const rechargedBs = dec(recharged?.total ?? '0');
  return {
    rechargedBs: fmt4(rechargedBs),
    // Lo reservado ya está debitado pero todavía no se consumió: se muestra aparte (RF-12).
    consumedBs: fmt4(rechargedBs.minus(availableBs).minus(reserved)),
    reservedBs: fmt4(reserved),
    availableBs: fmt4(availableBs),
    availableSms: availableSms(
      rows.map((r) => ({ id: String(r.id), balanceBs: r.balanceBs, unitPriceBs: r.unitPriceBs })),
    ),
    lots: rows,
  };
}

export interface RechargeInput {
  companyId: number;
  productId: number;
  /** Fecha del pago; por defecto hoy (RF-10a). */
  paymentDate?: DateKey;
  reference: string;
}

export interface RechargePreview {
  company: { id: number; name: string };
  product: { id: number; name: string; volume: number; priceUsd: string };
  paymentDate: DateKey;
  bcvRateDate: DateKey;
  /** Fecha pedida cuando no tenía tasa propia y se usó la última disponible anterior. */
  bcvFallbackFrom: DateKey | null;
  bcvRate: string;
  amountBs: string;
  unitPriceBs: string;
}

/** Calcula la recarga sin guardarla: tasa BCV según RF-10a, saldo en Bs y precio por SMS. */
export async function previewRecharge(
  ctx: AppContext,
  input: RechargeInput,
): Promise<RechargePreview> {
  const [company] = await ctx.db.select().from(companies).where(eq(companies.id, input.companyId));
  if (!company) throw notFound('Empresa no encontrada');
  const [product] = await ctx.db
    .select()
    .from(products)
    .where(and(eq(products.id, input.productId), isNull(products.deletedAt)));
  if (!product) throw notFound('Producto no encontrado');
  const now = today(ctx);
  const paymentDate = input.paymentDate ?? now;
  if (paymentDate > now)
    throw badRequest('La fecha del pago no puede ser futura', 'future_payment_date');
  const pick = pickBcvRate(await loadRateMap(ctx), { today: now, paymentDate });
  if (!pick.ok) {
    throw conflict(
      `No hay tasa BCV para el ${pick.date}. Cárguela manualmente con un motivo antes de registrar la recarga.`,
      'bcv_rate_missing',
      { date: pick.date },
    );
  }
  const amountBs = round4(dec(product.priceUsd).times(pick.rate));
  return {
    company: { id: company.id, name: company.name },
    product: {
      id: product.id,
      name: product.name,
      volume: product.volume,
      priceUsd: product.priceUsd,
    },
    paymentDate,
    bcvRateDate: pick.date,
    bcvFallbackFrom: pick.fallbackFrom ?? null,
    bcvRate: fmt4(pick.rate),
    amountBs: fmt4(amountBs),
    // Hacia abajo: así 15.000 SMS de la bolsa siempre salen exactos y el sobrante es polvo de redondeo.
    unitPriceBs: fmt8(floor8(amountBs.div(product.volume))),
  };
}

/** Registra la recarga: lote, asiento del ledger y saldo del lote en una sola transacción (RF-10, 11). */
export async function registerRecharge(
  ctx: AppContext,
  input: RechargeInput,
  actor: { id: number; ip: string },
): Promise<{ lotId: number } & RechargePreview> {
  const reference = input.reference.trim();
  if (reference === '')
    throw badRequest('La referencia del pago es obligatoria', 'reference_required');
  const preview = await previewRecharge(ctx, input);
  const duplicate = () =>
    conflict(`Ya existe una recarga con la referencia ${reference}`, 'reference_duplicate');
  const lotId = await ctx.db
    .transaction(async (tx) => {
      // La referencia de un pago es única: el mismo pago no se puede acreditar dos veces.
      const [dup] = await tx
        .select({ id: lots.id })
        .from(lots)
        .where(eq(lots.paymentRef, reference));
      if (dup) throw duplicate();
      const [res] = await tx.insert(lots).values({
        companyId: preview.company.id,
        productId: preview.product.id,
        productName: preview.product.name,
        volume: preview.product.volume,
        priceUsd: preview.product.priceUsd,
        paymentDate: preview.paymentDate,
        paymentRef: reference,
        bcvRate: preview.bcvRate,
        bcvRateDate: preview.bcvRateDate,
        amountBs: preview.amountBs,
        unitPriceBs: preview.unitPriceBs,
        createdBy: actor.id,
      });
      const id = res.insertId;
      await tx.insert(ledgerEntries).values({
        companyId: preview.company.id,
        lotId: id,
        type: 'recharge',
        amountBs: preview.amountBs,
        userId: actor.id,
        reason: `Recarga ${preview.product.name} ref. ${reference}`,
      });
      await tx
        .insert(lotBalances)
        .values({ lotId: id, companyId: preview.company.id, balanceBs: preview.amountBs });
      return id;
    })
    .catch((err: unknown) => {
      // Dos peticiones simultáneas pasan la revisión de arriba; el índice único decide cuál gana.
      if (isDuplicateKeyError(err)) throw duplicate();
      throw err;
    });
  await audit(ctx, {
    userId: actor.id,
    ip: actor.ip,
    action: 'recharge.create',
    entity: 'lot',
    entityId: lotId,
    data: {
      companyId: preview.company.id,
      productId: preview.product.id,
      reference,
      amountBs: preview.amountBs,
    },
  });
  return { lotId, ...preview };
}

/** Error 1062 de MySQL (entrada duplicada), directo o dentro de la causa que envuelve el driver. */
function isDuplicateKeyError(err: unknown): boolean {
  for (
    let e = err as { errno?: number; code?: string; cause?: unknown } | undefined, i = 0;
    e && i < 4;
    i++
  ) {
    if (e.errno === 1062 || e.code === 'ER_DUP_ENTRY') return true;
    e = e.cause as typeof e;
  }
  return false;
}

export async function listRecharges(ctx: Pick<AppContext, 'db'>, companyId?: number) {
  return ctx.db
    .select()
    .from(lots)
    .where(companyId === undefined ? undefined : eq(lots.companyId, companyId))
    .orderBy(desc(lots.createdAt), desc(lots.id))
    .limit(200);
}
