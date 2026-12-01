import { describe, expect, it } from 'vitest';
import { countSegments } from './segments.js';

const gsm = (n: number) => 'a'.repeat(n);

describe('segmentos (T07)', () => {
  it('GSM-7: bordes 160/161 y 306/307', () => {
    expect(countSegments(gsm(160))).toMatchObject({
      encoding: 'gsm7',
      segments: 1,
      concatenated: false,
    });
    expect(countSegments(gsm(161))).toMatchObject({ segments: 2, concatenated: true });
    expect(countSegments(gsm(306)).segments).toBe(2);
    expect(countSegments(gsm(307)).segments).toBe(3);
  });
  it('UCS-2: bordes 70/71 y 134/135', () => {
    const u = (n: number) => 'á'.repeat(n);
    expect(countSegments(u(70))).toMatchObject({ encoding: 'ucs2', segments: 1 });
    expect(countSegments(u(71)).segments).toBe(2);
    expect(countSegments(u(134)).segments).toBe(2);
    expect(countSegments(u(135)).segments).toBe(3);
  });
  it('los caracteres extendidos cuentan 2 en GSM-7', () => {
    expect(countSegments('€'.repeat(80))).toMatchObject({
      encoding: 'gsm7',
      length: 160,
      segments: 1,
    });
    expect(countSegments('€'.repeat(81)).segments).toBe(2);
    expect(countSegments('[x]').length).toBe(5);
  });
  it('las tildes (á, í, ó, ú) fuerzan UCS-2, pero ñ y é no', () => {
    expect(countSegments('camión').encoding).toBe('ucs2');
    expect(countSegments('año café').encoding).toBe('gsm7');
  });
  it('un emoji cuenta 2 unidades y fuerza UCS-2', () => {
    expect(countSegments('hola 😀')).toMatchObject({ encoding: 'ucs2', length: 7, segments: 1 });
    expect(countSegments('😀'.repeat(35)).segments).toBe(1);
    expect(countSegments('😀'.repeat(36)).segments).toBe(2);
  });
  it('un texto vacío no genera segmentos', () => {
    expect(countSegments('').segments).toBe(0);
  });
});
