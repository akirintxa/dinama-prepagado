import {
  pickBcvRate,
  productShare,
  weightedOperatorCost,
  type DateKey,
  type Operator,
} from '@dinama/core';
import { operatorRates } from '@dinama/db';
import { and, asc, lte } from 'drizzle-orm';
import type { AppContext } from '../context.js';
import { loadRateMap, today } from './bcv.js';

export const OPERATORS: Operator[] = ['digitel', 'movistar', 'movilnet'];

export type RateRow = typeof operatorRates.$inferSelect;

/** Tarifa vigente de cada operadora a una fecha: la de mayor `validFrom` que no pase de esa fecha (RF-8a). */
export async function currentRates(
  ctx: Pick<AppContext, 'db'>,
  date: DateKey,
): Promise<Partial<Record<Operator, RateRow>>> {
  const rows = await ctx.db
    .select()
    .from(operatorRates)
    .where(and(lte(operatorRates.validFrom, date)))
    .orderBy(asc(operatorRates.validFrom));
  const result: Partial<Record<Operator, RateRow>> = {};
  for (const row of rows) result[row.operator] = row;
  return result;
}

/**
 * Segmentos enviados por operadora en los últimos 30 días (RF-8b).
 * Todavía no hay envíos (llegan con la rebanada B): sin tráfico las operadoras pesan igual.
 */
export async function trafficSegments30d(
  _ctx: Pick<AppContext, 'db'>,
): Promise<Record<Operator, number>> {
  return { digitel: 0, movistar: 0, movilnet: 0 };
}

export interface OperatorCostView {
  bcv: { date: DateKey; rate: string } | null;
  ratesBs: Partial<Record<Operator, string>>;
  segments30d: Record<Operator, number>;
  avgBs: string | null;
  usdPerSms: string | null;
}

export async function operatorCostView(ctx: AppContext): Promise<OperatorCostView> {
  const now = today(ctx);
  const rates = await currentRates(ctx, now);
  const segments30d = await trafficSegments30d(ctx);
  const pick = pickBcvRate(await loadRateMap(ctx), { today: now });
  const ratesBs = Object.fromEntries(
    OPERATORS.filter((o) => rates[o]).map((o) => [o, rates[o]!.rateBs]),
  );
  const complete = OPERATORS.every((o) => rates[o]);
  if (!pick.ok || !complete) {
    return {
      bcv: pick.ok ? { date: pick.date, rate: pick.rate.toString() } : null,
      ratesBs,
      segments30d,
      avgBs: null,
      usdPerSms: null,
    };
  }
  const cost = weightedOperatorCost({
    ratesBs: {
      digitel: rates.digitel!.rateBs,
      movistar: rates.movistar!.rateBs,
      movilnet: rates.movilnet!.rateBs,
    },
    segments: segments30d,
    bcvRate: pick.rate,
  });
  return {
    bcv: { date: pick.date, rate: pick.rate.toString() },
    ratesBs,
    segments30d,
    avgBs: cost.avgBs.toString(),
    usdPerSms: cost.usdPerSms.toString(),
  };
}

export function withShare(
  product: { priceUsd: string; volume: number },
  usdPerSms: string | null,
): { operatorCostUsd: string | null; shareUsd: string | null } {
  if (usdPerSms === null) return { operatorCostUsd: null, shareUsd: null };
  const r = productShare({
    priceUsd: product.priceUsd,
    volume: product.volume,
    operatorCostUsd: usdPerSms,
  });
  return { operatorCostUsd: r.operatorCostTotalUsd.toString(), shareUsd: r.shareUsd.toString() };
}
