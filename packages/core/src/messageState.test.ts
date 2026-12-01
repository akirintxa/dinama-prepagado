import { describe, expect, it } from 'vitest';
import { isFinal, isSuccessful, transition } from './messageState.js';

describe('máquina de estados de mensajes (T16)', () => {
  it('encolado → enviado con el ack', () => {
    expect(transition('queued', { type: 'ack' })).toEqual({ status: 'sent', changed: true });
  });
  it('enviado → confirmado con DLR 10', () => {
    expect(transition('sent', { type: 'dlr', statusCode: 10 })).toEqual({
      status: 'confirmed',
      changed: true,
    });
  });
  it.each([100, 0, 99])('enviado → error con DLR %s', (statusCode) => {
    expect(transition('sent', { type: 'dlr', statusCode })).toEqual({
      status: 'error',
      changed: true,
    });
  });
  it('encolado → error de despacho', () => {
    expect(transition('queued', { type: 'dispatch_failed' })).toEqual({
      status: 'dispatch_error',
      changed: true,
    });
  });
  it.each(['confirmed', 'error', 'dispatch_error'] as const)(
    '%s es final: un DLR tardío no lo cambia',
    (s) => {
      expect(isFinal(s)).toBe(true);
      expect(transition(s, { type: 'dlr', statusCode: 10 })).toEqual({
        status: s,
        changed: false,
        note: 'late_dlr',
      });
      expect(transition(s, { type: 'dlr', statusCode: 100 }).changed).toBe(false);
      expect(transition(s, { type: 'ack' }).changed).toBe(false);
    },
  );
  it('un DLR antes del ack no cambia el estado y queda anotado', () => {
    expect(transition('queued', { type: 'dlr', statusCode: 10 })).toEqual({
      status: 'queued',
      changed: false,
      note: 'dlr_before_ack',
    });
  });
  it('exitosos = enviados + confirmados', () => {
    expect(
      ['queued', 'sent', 'confirmed', 'error', 'dispatch_error'].map((s) =>
        isSuccessful(s as never),
      ),
    ).toEqual([false, true, true, false, false]);
  });
});
