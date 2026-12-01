import { dec, D, round4, round8, type Dec, type MoneyInput } from './money.js';
import type { Lot } from './ledger.js';

/** SMS disponibles estimados: suma de floor(saldo del lote / precio unitario) (RF-12). */
export function availableSms(lots: readonly Lot[]): number {
  return lots.reduce((acc, lot) => {
    const unit = round8(lot.unitPriceBs);
    if (unit.lte(0)) return acc;
    return acc + Math.max(dec(lot.balanceBs).div(unit).floor().toNumber(), 0);
  }, 0);
}

export function totalBalanceBs(lots: readonly Lot[]): Dec {
  return lots.reduce<Dec>((acc, lot) => acc.plus(dec(lot.balanceBs)), new D(0));
}

export interface AdjustmentEntry {
  lotId: string;
  amountBs: Dec;
}

/**
 * Ajuste mensual B (preparado para la fase 2): descuenta un porcentaje del saldo restante de cada lote.
 * `pct` es una fracción (0.10 = 10%). El precio unitario del lote no cambia.
 */
export function monthlyAdjustment(lots: readonly Lot[], pct: MoneyInput): AdjustmentEntry[] {
  const p = dec(pct);
  if (p.lt(0) || p.gt(1)) throw new Error('El porcentaje de ajuste debe estar entre 0 y 1');
  return lots
    .map((lot) => ({ lotId: lot.id, amountBs: round4(dec(lot.balanceBs).times(p)).neg() }))
    .filter((e) => !e.amountBs.isZero());
}
