import { describe, expect, it } from 'vitest';
import { dec, round4, round8, sum } from './money.js';

describe('dinero (T05)', () => {
  it('evita los errores de coma flotante', () => {
    expect(dec('0.1').plus('0.2').toString()).toBe('0.3');
    expect(sum(['0.1', '0.2', '0.3']).toString()).toBe('0.6');
  });
  it('redondea a 4 y 8 decimales, mitad hacia arriba', () => {
    expect(round4('1.23455').toString()).toBe('1.2346');
    expect(round4('1.23454').toString()).toBe('1.2345');
    expect(round8('0.123456785').toString()).toBe('0.12345679');
  });
  it('rechaza valores no finitos', () => {
    expect(() => dec(Number.NaN)).toThrow();
  });
});
