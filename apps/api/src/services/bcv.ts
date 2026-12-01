import { caracasDate, dec, round4, type DateKey } from '@dinama/core';
import { bcvRates } from '@dinama/db';
import { desc, eq } from 'drizzle-orm';
import type { AppContext } from '../context.js';
import { badRequest } from '../errors.js';

export type BcvRow = typeof bcvRates.$inferSelect;

export const today = (ctx: Pick<AppContext, 'now'>): DateKey => caracasDate(ctx.now());

export async function loadRateMap(ctx: Pick<AppContext, 'db'>): Promise<Map<DateKey, string>> {
  const rows = await ctx.db.select().from(bcvRates).orderBy(desc(bcvRates.rateDate)).limit(60);
  return new Map(rows.map((r) => [r.rateDate, r.rate]));
}

export async function rateFor(
  ctx: Pick<AppContext, 'db'>,
  date: DateKey,
): Promise<BcvRow | undefined> {
  const [row] = await ctx.db.select().from(bcvRates).where(eq(bcvRates.rateDate, date));
  return row;
}

/** Valida la respuesta de DolarApi: campo `promedio` numérico y mayor que 0 (S11). */
export function parseDolarApi(payload: unknown): string {
  const promedio = (payload as { promedio?: unknown } | null)?.promedio;
  const n =
    typeof promedio === 'number' ? promedio : typeof promedio === 'string' ? Number(promedio) : NaN;
  if (!Number.isFinite(n) || n <= 0)
    throw new Error('La respuesta de la fuente de la tasa BCV no es válida');
  return round4(n.toString()).toString();
}

export type SyncResult = { ok: true; created: boolean; row: BcvRow } | { ok: false; error: string };

/**
 * Consulta la tasa de hoy (una vez por día). Si falla no inventa una tasa: avisa para cargarla a mano (RF-10a).
 */
export async function syncBcvToday(ctx: AppContext): Promise<SyncResult> {
  const date = today(ctx);
  const existing = await rateFor(ctx, date);
  if (existing) return { ok: true, created: false, row: existing };
  try {
    const rate = parseDolarApi(await ctx.fetchJson(ctx.config.BCV_API_URL, 6000));
    await ctx.db.insert(bcvRates).values({ rateDate: date, rate, source: 'auto' });
    const row = await rateFor(ctx, date);
    return { ok: true, created: true, row: row! };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Error consultando la tasa BCV',
    };
  }
}

/** Carga manual con motivo obligatorio (RF-10a). Reemplaza la tasa de esa fecha si ya existía. */
export async function setManualRate(
  ctx: AppContext,
  input: { date: DateKey; rate: string; reason: string; userId: number },
): Promise<BcvRow> {
  if (input.reason.trim().length < 3)
    throw badRequest('El motivo es obligatorio', 'reason_required');
  if (dec(input.rate).lte(0)) throw badRequest('La tasa debe ser mayor que cero');
  const rate = round4(input.rate).toString();
  const existing = await rateFor(ctx, input.date);
  if (existing) {
    await ctx.db
      .update(bcvRates)
      .set({ rate, source: 'manual', reason: input.reason.trim(), createdBy: input.userId })
      .where(eq(bcvRates.id, existing.id));
  } else {
    await ctx.db.insert(bcvRates).values({
      rateDate: input.date,
      rate,
      source: 'manual',
      reason: input.reason.trim(),
      createdBy: input.userId,
    });
  }
  return (await rateFor(ctx, input.date))!;
}
