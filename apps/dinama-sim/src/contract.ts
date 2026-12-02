/**
 * ⚠️ SUPUESTO: nombres de campos provisionales, iguales a apps/api/src/services/dinamaContract.ts.
 * Cuando se confirme el formato real de Dinama, se cambian en ambos archivos.
 */
export interface SimMessage {
  messageId: string;
  destination: string;
  text: string;
}
export interface SimBatchBody {
  type?: string;
  serviceSID?: string;
  requestDeliveryStatus?: boolean;
  messages?: SimMessage[];
}
