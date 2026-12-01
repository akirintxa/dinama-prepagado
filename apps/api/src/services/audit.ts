import { auditLog } from '@dinama/db';
import type { AppContext } from '../context.js';

export interface AuditEvent {
  userId?: number | null;
  action: string;
  entity?: string;
  entityId?: string | number | null;
  ip?: string;
  data?: Record<string, unknown>;
}

/** Bitácora de auditoría (RF-38). Nunca incluye secretos. */
export async function audit(ctx: Pick<AppContext, 'db'>, event: AuditEvent): Promise<void> {
  await ctx.db.insert(auditLog).values({
    userId: event.userId ?? null,
    action: event.action,
    entity: event.entity ?? '',
    entityId:
      event.entityId === undefined || event.entityId === null ? null : String(event.entityId),
    ip: event.ip ?? '',
    data: event.data ?? null,
  });
}
