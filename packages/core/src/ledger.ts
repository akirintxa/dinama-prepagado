import { dec, D, round4, round8, type Dec, type MoneyInput } from './money.js';

export interface Lot {
  id: string;
  /** Saldo restante del lote en Bs. */
  balanceBs: MoneyInput;
  /** Precio unitario (Bs por segmento) del lote. */
  unitPriceBs: MoneyInput;
}

export interface Allocation {
  /** null = segmentos cubiertos con sobregiro (sin lote). */
  lotId: string | null;
  segments: number;
  unitPriceBs: Dec;
  amountBs: Dec;
}

export type DebitPlan =
  | { ok: true; allocations: Allocation[]; totalBs: Dec; overdraftBs: Dec }
  | { ok: false; shortfallSegments: number; shortfallBs: Dec | null };

export interface DebitOptions {
  /** Margen de sobregiro que todavía queda disponible, en Bs (límite menos lo ya usado). Por defecto 0. */
  overdraftHeadroomBs?: MoneyInput;
  /** Precio por segmento a usar si no hay ningún lote (solo con sobregiro). */
  fallbackUnitPriceBs?: MoneyInput;
}

function assertSegments(n: number): void {
  if (!Number.isInteger(n) || n < 0)
    throw new Error('Los segmentos deben ser un entero no negativo');
}

/**
 * Débito FIFO (RF-13, 25, 26, 27). `lots` debe venir de más antiguo a más nuevo.
 * En cada lote se toman min(restantes, floor(saldo / precio unitario)) segmentos.
 * Lo que sobre se cobra al precio del último lote como sobregiro, si el margen alcanza.
 */
export function planDebit(
  lots: readonly Lot[],
  segments: number,
  options: DebitOptions = {},
): DebitPlan {
  assertSegments(segments);
  const allocations: Allocation[] = [];
  let remaining = segments;

  for (const lot of lots) {
    if (remaining === 0) break;
    const unit = round8(lot.unitPriceBs);
    if (unit.lte(0)) throw new Error(`Precio unitario inválido en el lote ${lot.id}`);
    const usable = dec(lot.balanceBs).div(unit).floor().toNumber();
    const take = Math.min(remaining, Math.max(usable, 0));
    if (take > 0) {
      allocations.push({
        lotId: lot.id,
        segments: take,
        unitPriceBs: unit,
        amountBs: round4(unit.times(take)),
      });
      remaining -= take;
    }
  }

  if (remaining > 0) {
    const last = lots.at(-1);
    const refPrice = last
      ? round8(last.unitPriceBs)
      : options.fallbackUnitPriceBs !== undefined
        ? round8(options.fallbackUnitPriceBs)
        : null;
    const headroom = dec(options.overdraftHeadroomBs ?? 0);
    if (refPrice === null) return { ok: false, shortfallSegments: remaining, shortfallBs: null };
    const covered = headroom.lte(0) ? 0 : headroom.div(refPrice).floor().toNumber();
    if (covered < remaining) {
      const missing = remaining - covered;
      return {
        ok: false,
        shortfallSegments: missing,
        shortfallBs: round4(refPrice.times(missing)),
      };
    }
    allocations.push({
      lotId: null,
      segments: remaining,
      unitPriceBs: refPrice,
      amountBs: round4(refPrice.times(remaining)),
    });
  }

  const totalBs = allocations.reduce<Dec>((acc, a) => acc.plus(a.amountBs), new D(0));
  const overdraftBs = allocations
    .filter((a) => a.lotId === null)
    .reduce<Dec>((acc, a) => acc.plus(a.amountBs), new D(0));
  return { ok: true, allocations, totalBs, overdraftBs };
}

export interface RefundableAllocation {
  lotId: string | null;
  segments: number;
  unitPriceBs: MoneyInput;
  /** Segmentos de esta asignación que ya fueron devueltos antes. */
  refundedSegments?: number;
}

export interface RefundEntry {
  /** Posición de la asignación de origen en la lista recibida. */
  index: number;
  lotId: string | null;
  segments: number;
  amountBs: Dec;
}

export interface RefundPlan {
  entries: RefundEntry[];
  /** Segmentos realmente devueltos; menor que lo pedido si ya estaban devueltos (idempotente). */
  refundedSegments: number;
}

/**
 * Reverso proporcional por lote (RF-29, 30). Cada lote recupera su parte con su mismo precio unitario.
 * Pedir de nuevo un reverso ya hecho devuelve 0 segmentos, nunca más de lo debitado.
 */
export function planRefund(
  allocations: readonly RefundableAllocation[],
  segmentsToRefund: number,
): RefundPlan {
  assertSegments(segmentsToRefund);
  const capacities = allocations.map((a) => Math.max(a.segments - (a.refundedSegments ?? 0), 0));
  const totalCapacity = capacities.reduce((acc, c) => acc + c, 0);
  const target = Math.min(segmentsToRefund, totalCapacity);
  if (target === 0) return { entries: [], refundedSegments: 0 };

  // Reparto proporcional con el método del mayor resto.
  const shares = capacities.map((cap) => Math.floor((target * cap) / totalCapacity));
  let leftover = target - shares.reduce((acc, s) => acc + s, 0);
  const order = capacities
    .map((cap, i) => ({ i, rest: (target * cap) % totalCapacity }))
    .filter(({ i }) => shares[i]! < capacities[i]!)
    .sort((a, b) => b.rest - a.rest || a.i - b.i);
  for (const { i } of order) {
    if (leftover === 0) break;
    shares[i]! += 1;
    leftover -= 1;
  }

  const entries: RefundEntry[] = [];
  allocations.forEach((a, i) => {
    const seg = shares[i]!;
    if (seg > 0)
      entries.push({
        index: i,
        lotId: a.lotId,
        segments: seg,
        amountBs: round4(round8(a.unitPriceBs).times(seg)),
      });
  });
  return { entries, refundedSegments: target };
}
