import { describe, expect, it } from 'vitest';
import { normalizePhone } from './phone.js';

describe('teléfonos (T06)', () => {
  it.each([
    ['04121234567', '584121234567', 'digitel'],
    ['4141234567', '584141234567', 'movistar'],
    ['584161234567', '584161234567', 'movilnet'],
    ['+58 424 123 4567', '584241234567', 'movistar'],
    ['0426-123-4567', '584261234567', 'movilnet'],
    [4121234567, '584121234567', 'digitel'],
    ['0422 1234567', '584221234567', 'digitel'],
  ])('acepta %s', (raw, phone, operator) => {
    expect(normalizePhone(raw)).toEqual({ ok: true, phone, operator });
  });

  it.each([
    [null, 'empty'],
    ['  ', 'empty'],
    ['abc', 'unreadable'],
    ['0412-12a4567', 'unreadable'],
    ['041212345', 'bad_length'],
    ['041212345678', 'bad_length'],
    ['02121234567', 'bad_prefix'],
    ['04151234567', 'bad_prefix'],
    ['584151234567', 'bad_prefix'],
  ])('rechaza %s', (raw, reason) => {
    expect(normalizePhone(raw)).toEqual({ ok: false, reason });
  });
});
