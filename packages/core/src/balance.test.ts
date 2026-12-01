import { describe, expect, it } from 'vitest';
import { availableSms, monthlyAdjustment, totalBalanceBs } from './balance.js';

describe('SMS disponibles y ajuste B (T15)', () => {
  const lots = [
    { id: 'A', balanceBs: '10', unitPriceBs: '3' }, // 3 SMS (sobran 1 Bs)
    { id: 'B', balanceBs: '8', unitPriceBs: '2' }, // 4 SMS
  ];
  it('suma floor por lote', () => {
    expect(availableSms(lots)).toBe(7);
    expect(totalBalanceBs(lots).toString()).toBe('18');
  });
  it('caso 4.000 → 3.600 con ajuste de 10%', () => {
    const lot = { id: 'A', balanceBs: '2000', unitPriceBs: '0.5' };
    expect(availableSms([lot])).toBe(4000);
    const [entry] = monthlyAdjustment([lot], '0.10');
    expect(entry!.amountBs.toString()).toBe('-200');
    const after = { ...lot, balanceBs: '1800' };
    expect(availableSms([after])).toBe(3600);
  });
  it('el ajuste es por lote y no toca el precio unitario', () => {
    const entries = monthlyAdjustment(lots, '0.1');
    expect(entries.map((e) => [e.lotId, e.amountBs.toString()])).toEqual([
      ['A', '-1'],
      ['B', '-0.8'],
    ]);
  });
  it('valida el porcentaje', () => {
    expect(() => monthlyAdjustment(lots, '1.5')).toThrow();
    expect(() => monthlyAdjustment(lots, '-0.1')).toThrow();
  });
});
