import { describe, expect, it } from 'vitest';
import { optOutHasMore, optOutWindows } from './optout.js';

const d = (s: string) => new Date(`${s}T00:00:00Z`);

describe('ventanas de opt-out (T17)', () => {
  it('un rango corto es una sola ventana', () => {
    expect(optOutWindows(d('2026-12-01'), d('2026-12-05'))).toEqual([
      { from: d('2026-12-01'), to: d('2026-12-05') },
    ]);
  });
  it('exactamente 15 días es una ventana', () => {
    expect(optOutWindows(d('2026-12-01'), d('2026-12-16'))).toHaveLength(1);
  });
  it('15 días y un segundo son dos ventanas contiguas', () => {
    const w = optOutWindows(d('2026-12-01'), new Date(d('2026-12-16').getTime() + 1000));
    expect(w).toHaveLength(2);
    expect(w[0]!.to).toEqual(w[1]!.from);
  });
  it('un rango largo se parte sin huecos ni solapes y termina en el final', () => {
    const w = optOutWindows(d('2026-10-01'), d('2026-12-01'));
    expect(w).toHaveLength(5);
    for (let i = 1; i < w.length; i++) expect(w[i]!.from).toEqual(w[i - 1]!.to);
    expect(w.at(-1)!.to).toEqual(d('2026-12-01'));
    expect(w.every((x) => x.to.getTime() - x.from.getTime() <= 15 * 86_400_000)).toBe(true);
  });
  it('sin rango no hay ventanas', () => {
    expect(optOutWindows(d('2026-12-01'), d('2026-12-01'))).toEqual([]);
  });
  it('paginación: una página completa indica que puede haber más', () => {
    expect(optOutHasMore(15000)).toBe(true);
    expect(optOutHasMore(14999)).toBe(false);
  });
});
