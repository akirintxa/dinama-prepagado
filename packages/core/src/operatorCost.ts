import { dec, D, round8, type Dec, type MoneyInput } from './money.js';
import type { Operator } from './phone.js';

const OPERATORS: Operator[] = ['digitel', 'movistar', 'movilnet'];

export interface OperatorCost {
  /** Tarifa promedio ponderada en Bs por SMS. */
  avgBs: Dec;
  /** Costo de operadora en USD por SMS con la tasa BCV de hoy. */
  usdPerSms: Dec;
}

/**
 * Costo de operadora (RF-8b): tarifas en Bs ponderadas por los segmentos reales de los últimos 30 días,
 * divididas entre la tasa BCV de hoy. Sin tráfico, las tres operadoras pesan igual.
 */
export function weightedOperatorCost(input: {
  ratesBs: Record<Operator, MoneyInput>;
  segments: Record<Operator, number>;
  bcvRate: MoneyInput;
}): OperatorCost {
  const rate = dec(input.bcvRate);
  if (rate.lte(0)) throw new Error('La tasa BCV debe ser mayor que cero');
  const total = OPERATORS.reduce((acc, op) => acc + input.segments[op], 0);
  const weight = (op: Operator): Dec =>
    total === 0 ? new D(1).div(3) : new D(input.segments[op]).div(total);
  const avgBs = OPERATORS.reduce<Dec>(
    (acc, op) => acc.plus(dec(input.ratesBs[op]).times(weight(op))),
    new D(0),
  );
  return { avgBs: round8(avgBs), usdPerSms: round8(avgBs.div(rate)) };
}

/** Participación de Dinama de un producto de monto fijo: precio menos costo de operadora del volumen (RF-7). */
export function productShare(input: {
  priceUsd: MoneyInput;
  volume: number;
  operatorCostUsd: MoneyInput;
}): {
  operatorCostTotalUsd: Dec;
  shareUsd: Dec;
} {
  const operatorCostTotalUsd = dec(input.operatorCostUsd).times(input.volume);
  return { operatorCostTotalUsd, shareUsd: dec(input.priceUsd).minus(operatorCostTotalUsd) };
}
