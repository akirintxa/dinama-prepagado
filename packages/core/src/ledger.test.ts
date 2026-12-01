import { describe, expect, it } from 'vitest';
import { planDebit, planRefund, type Lot } from './ledger.js';

const lot = (id: string, balance: string, unit: string): Lot => ({
  id,
  balanceBs: balance,
  unitPriceBs: unit,
});

describe('débito FIFO (T12)', () => {
  it('un lote', () => {
    const r = planDebit([lot('A', '100', '2')], 30);
    expect(r).toMatchObject({ ok: true });
    if (r.ok) {
      expect(r.allocations).toHaveLength(1);
      expect(r.allocations[0]).toMatchObject({ lotId: 'A', segments: 30 });
      expect(r.totalBs.toString()).toBe('60');
    }
  });
  it('dos lotes: consume el más antiguo primero', () => {
    const r = planDebit([lot('A', '10', '2'), lot('B', '100', '4')], 8);
    if (!r.ok) throw new Error('debía alcanzar');
    expect(r.allocations.map((a) => [a.lotId, a.segments, a.amountBs.toString()])).toEqual([
      ['A', 5, '10'],
      ['B', 3, '12'],
    ]);
    expect(r.totalBs.toString()).toBe('22');
  });
  it('tres lotes, con uno ya agotado', () => {
    const r = planDebit([lot('A', '0', '2'), lot('B', '6', '3'), lot('C', '50', '5')], 5);
    if (!r.ok) throw new Error('debía alcanzar');
    expect(r.allocations.map((a) => [a.lotId, a.segments])).toEqual([
      ['B', 2],
      ['C', 3],
    ]);
  });
  it('saldo exacto', () => {
    const r = planDebit([lot('A', '10', '2'), lot('B', '8', '4')], 7);
    expect(r.ok).toBe(true);
  });
  it('faltante sin sobregiro: informa segmentos y Bs, sin débito parcial', () => {
    const r = planDebit([lot('A', '10', '2'), lot('B', '8', '4')], 10);
    expect(r).toEqual({ ok: false, shortfallSegments: 3, shortfallBs: expect.anything() });
    if (!r.ok) expect(r.shortfallBs?.toString()).toBe('12');
  });
  it('una fracción menor al precio unitario no alcanza para un segmento', () => {
    const r = planDebit([lot('A', '1.9', '2')], 1);
    expect(r.ok).toBe(false);
  });
  it('cero segmentos no genera asientos', () => {
    expect(planDebit([lot('A', '10', '2')], 0)).toMatchObject({ ok: true, allocations: [] });
  });
  it('rechaza segmentos negativos o con decimales', () => {
    expect(() => planDebit([], -1)).toThrow();
    expect(() => planDebit([], 1.5)).toThrow();
  });
});

describe('sobregiro (T13)', () => {
  const lots = [lot('A', '10', '2')];
  it('con límite 0 no permite pasarse', () => {
    expect(planDebit(lots, 6, { overdraftHeadroomBs: 0 }).ok).toBe(false);
  });
  it('cubre lo que sobra al precio del último lote, dentro del límite', () => {
    const r = planDebit(lots, 8, { overdraftHeadroomBs: '6' });
    if (!r.ok) throw new Error('debía alcanzar');
    expect(r.allocations.map((a) => [a.lotId, a.segments])).toEqual([
      ['A', 5],
      [null, 3],
    ]);
    expect(r.overdraftBs.toString()).toBe('6');
    expect(r.totalBs.toString()).toBe('16');
  });
  it('si excede el límite, rechaza todo e informa el faltante', () => {
    const r = planDebit(lots, 9, { overdraftHeadroomBs: '6' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect([r.shortfallSegments, r.shortfallBs?.toString()]).toEqual([1, '2']);
  });
  it('sin lotes usa el precio de respaldo solo si se indica', () => {
    expect(planDebit([], 3, { overdraftHeadroomBs: 10 })).toMatchObject({
      ok: false,
      shortfallBs: null,
    });
    expect(planDebit([], 3, { overdraftHeadroomBs: 10, fallbackUnitPriceBs: 2 })).toMatchObject({
      ok: true,
    });
  });
});

describe('reverso proporcional por lote (T14)', () => {
  const allocations = [
    { lotId: 'A', segments: 60, unitPriceBs: '2' },
    { lotId: 'B', segments: 40, unitPriceBs: '4' },
  ];
  it('reverso total devuelve cada lote con su precio', () => {
    const r = planRefund(allocations, 100);
    expect(r.entries.map((e) => [e.lotId, e.segments, e.amountBs.toString()])).toEqual([
      ['A', 60, '120'],
      ['B', 40, '160'],
    ]);
  });
  it('reverso parcial es proporcional', () => {
    const r = planRefund(allocations, 50);
    expect(r.entries.map((e) => [e.lotId, e.segments])).toEqual([
      ['A', 30],
      ['B', 20],
    ]);
    expect(r.refundedSegments).toBe(50);
  });
  it('reparte el resto sin perder segmentos', () => {
    const r = planRefund(
      [
        { lotId: 'A', segments: 1, unitPriceBs: '1' },
        { lotId: 'B', segments: 1, unitPriceBs: '1' },
        { lotId: 'C', segments: 1, unitPriceBs: '1' },
      ],
      2,
    );
    expect(r.entries.reduce((a, e) => a + e.segments, 0)).toBe(2);
  });
  it('es idempotente: repetir un reverso ya hecho no devuelve nada', () => {
    const first = planRefund(allocations, 100);
    const done = allocations.map((a, i) => ({
      ...a,
      refundedSegments: first.entries[i]!.segments,
    }));
    const again = planRefund(done, 100);
    expect(again).toEqual({ entries: [], refundedSegments: 0 });
  });
  it('nunca devuelve más de lo debitado', () => {
    expect(planRefund(allocations, 500).refundedSegments).toBe(100);
  });
  it('devuelve el sobregiro a su asignación sin lote', () => {
    const r = planRefund([{ lotId: null, segments: 3, unitPriceBs: '2' }], 3);
    expect(r.entries[0]).toMatchObject({ lotId: null, segments: 3 });
  });
});
