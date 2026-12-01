export type MessageStatus = 'queued' | 'sent' | 'confirmed' | 'error' | 'dispatch_error';

export type MessageEvent =
  { type: 'ack' } | { type: 'dlr'; statusCode: number } | { type: 'dispatch_failed' };

export interface Transition {
  status: MessageStatus;
  changed: boolean;
  /** Eventos que no cambian el estado y conviene dejar en bitácora (RF-32c). */
  note?: 'late_dlr' | 'dlr_before_ack' | 'ignored';
}

const FINAL: ReadonlySet<MessageStatus> = new Set(['confirmed', 'error', 'dispatch_error']);

export const isFinal = (s: MessageStatus): boolean => FINAL.has(s);
/** Exitosos = Enviados + Confirmados (RF-33). */
export const isSuccessful = (s: MessageStatus): boolean => s === 'sent' || s === 'confirmed';

/** Máquina de estados del mensaje (RF-32, 32a-c, 33). */
export function transition(status: MessageStatus, event: MessageEvent): Transition {
  switch (event.type) {
    case 'ack':
      return status === 'queued'
        ? { status: 'sent', changed: true }
        : { status, changed: false, note: 'ignored' };
    case 'dispatch_failed':
      return status === 'queued'
        ? { status: 'dispatch_error', changed: true }
        : { status, changed: false, note: 'ignored' };
    case 'dlr':
      if (status === 'sent') {
        return { status: event.statusCode === 10 ? 'confirmed' : 'error', changed: true };
      }
      if (status === 'queued') return { status, changed: false, note: 'dlr_before_ack' };
      return { status, changed: false, note: 'late_dlr' };
  }
}
