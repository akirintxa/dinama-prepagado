/**
 * Mismo contrato que apps/api/src/services/dinamaContract.ts (documentación pública de Dinama).
 * Cada mensaje trae `recipient`, `message` y `messageId`; la respuesta es un ack y el aviso de
 * entrega es un receipt con statusCode 10 (recibido) o 100 (no despachado).
 */
export interface SimMessage {
  recipient: string;
  message: string;
  messageId?: string;
}
export interface SimBatchBody {
  type?: string;
  serviceSID?: string;
  requestDeliveryStatus?: boolean;
  messages?: SimMessage[];
}

export const ack = (errorCode: number, errorDescription: string) => ({
  type: 'ack',
  errorCode,
  errorDescription,
});
