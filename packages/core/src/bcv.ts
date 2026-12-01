import { dec, type Dec, type MoneyInput } from './money.js';

/** Fecha calendario en formato YYYY-MM-DD. */
export type DateKey = string;

const DAY_MS = 24 * 60 * 60 * 1000;
const toUtc = (d: DateKey): number => Date.parse(`${d}T00:00:00Z`);
const toKey = (ms: number): DateKey => new Date(ms).toISOString().slice(0, 10);

/** Fecha de Venezuela (America/Caracas, UTC-4, sin horario de verano) de un instante. */
export function caracasDate(now: Date): DateKey {
  return toKey(now.getTime() - 4 * 60 * 60 * 1000);
}

export function isBusinessDay(date: DateKey, holidays: ReadonlySet<DateKey> = new Set()): boolean {
  const dow = new Date(toUtc(date)).getUTCDay();
  return dow !== 0 && dow !== 6 && !holidays.has(date);
}

/** La misma fecha si es hábil; si no, el día hábil anterior. */
export function lastBusinessDayOnOrBefore(
  date: DateKey,
  holidays: ReadonlySet<DateKey> = new Set(),
): DateKey {
  let ms = toUtc(date);
  while (!isBusinessDay(toKey(ms), holidays)) ms -= DAY_MS;
  return toKey(ms);
}

export interface BcvQuery {
  today: DateKey;
  /** Día del pago. Si es anterior a hoy se usa su tasa, para no perjudicar al cliente (RF-10a). */
  paymentDate?: DateKey;
  holidays?: ReadonlySet<DateKey>;
}

/** Fecha cuya tasa BCV corresponde usar. */
export function bcvReferenceDate(q: BcvQuery): DateKey {
  const pay = q.paymentDate;
  if (pay !== undefined && pay > q.today) throw new Error('La fecha del pago no puede ser futura');
  const base = pay !== undefined && pay < q.today ? pay : q.today;
  return lastBusinessDayOnOrBefore(base, q.holidays);
}

export type BcvPick =
  { ok: true; date: DateKey; rate: Dec } | { ok: false; date: DateKey; reason: 'missing_rate' };

/** Elige la tasa de la fecha de referencia. Nunca inventa una: si falta, avisa para cargarla a mano. */
export function pickBcvRate(rates: ReadonlyMap<DateKey, MoneyInput>, q: BcvQuery): BcvPick {
  const date = bcvReferenceDate(q);
  const rate = rates.get(date);
  if (rate === undefined || dec(rate).lte(0)) return { ok: false, date, reason: 'missing_rate' };
  return { ok: true, date, rate: dec(rate) };
}
