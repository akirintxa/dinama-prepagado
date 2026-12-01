import { describe, expect, it } from 'vitest';
import { dec, floor8, fmt4, fmt8, round4, round8, sum } from './money.js';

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

describe('formato y redondeo hacia abajo', () => {
  it('floor8 nunca sube el precio unitario', () => {
    expect(floor8('1.591501146666').toString()).toBe('1.59150114');
    expect(round8('1.591501146666').toString()).toBe('1.59150115');
  });
  it('fmt4 y fmt8 rellenan con ceros', () => {
    expect(fmt4('0')).toBe('0.0000');
    expect(fmt4('50')).toBe('50.0000');
    expect(fmt8('1.832')).toBe('1.83200000');
  });
});
