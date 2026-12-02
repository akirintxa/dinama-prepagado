import { describe, expect, it } from 'vitest';
import { bcvReferenceDate, caracasDate, pickBcvRate } from './bcv.js';

// 2026-12-04 es viernes, 05 sábado, 06 domingo, 07 lunes
const rates = new Map([
  ['2026-12-03', '50.1000'],
  ['2026-12-04', '51.2000'],
  ['2026-12-07', '52.3000'],
]);

describe('tasa BCV por fecha (T78)', () => {
  it('por defecto usa la de hoy', () => {
    expect(pickBcvRate(rates, { today: '2026-12-07' })).toMatchObject({
      ok: true,
      date: '2026-12-07',
    });
  });
  it('si el pago se registra días después, usa la del día del pago', () => {
    const r = pickBcvRate(rates, { today: '2026-12-07', paymentDate: '2026-12-03' });
    expect(r.ok && r.rate.toString()).toBe('50.1');
  });
  it('en sábado y domingo usa la del último día hábil', () => {
    expect(bcvReferenceDate({ today: '2026-12-05' })).toBe('2026-12-04');
    expect(bcvReferenceDate({ today: '2026-12-06' })).toBe('2026-12-04');
    expect(bcvReferenceDate({ today: '2026-12-07', paymentDate: '2026-12-06' })).toBe('2026-12-04');
  });
  it('un feriado entre semana usa el hábil anterior', () => {
    expect(bcvReferenceDate({ today: '2026-12-07', holidays: new Set(['2026-12-07']) })).toBe(
      '2026-12-04',
    );
  });
  it('si falta la tasa de la fecha usa la última disponible anterior y lo indica', () => {
    const r = pickBcvRate(rates, { today: '2026-12-08' });
    expect(r).toMatchObject({ ok: true, date: '2026-12-07', fallbackFrom: '2026-12-08' });
    expect(r.ok && r.rate.toString()).toBe('52.3');
  });
  it('si no existe ninguna tasa anterior no inventa una', () => {
    expect(pickBcvRate(rates, { today: '2026-12-02' })).toEqual({
      ok: false,
      date: '2026-12-02',
      reason: 'missing_rate',
    });
  });
  it('una tasa de la fecha exacta no marca respaldo', () => {
    expect(pickBcvRate(rates, { today: '2026-12-07' })).not.toHaveProperty('fallbackFrom');
  });
  it('rechaza un pago con fecha futura', () => {
    expect(() => bcvReferenceDate({ today: '2026-12-01', paymentDate: '2026-12-02' })).toThrow();
  });
  it('la fecha de Caracas es UTC-4', () => {
    expect(caracasDate(new Date('2026-12-01T02:30:00Z'))).toBe('2026-11-30');
    expect(caracasDate(new Date('2026-12-01T04:00:00Z'))).toBe('2026-12-01');
  });
});
