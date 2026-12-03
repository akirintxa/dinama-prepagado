import { companies, rejectedUploads, users } from '@dinama/db';
import { and, desc, eq } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { notFound } from '../errors.js';
import { actorOf, parse, requireRole } from '../http.js';
import { audit } from '../services/audit.js';

const STATUSES = ['pending', 'contacted', 'false_positive', 'confirmed'] as const;
const listQuery = z.object({
  status: z.enum(STATUSES).optional(),
  companyId: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
  offset: z.coerce.number().int().min(0).default(0),
});
const idParam = z.object({ id: z.coerce.number().int().positive() });
const patchBody = z.object({ reviewStatus: z.enum(STATUSES) });

/** Seguimiento de archivos rechazados por contenido prohibido (RF-44, 46): lo revisa Dinama. */
export const adminRejectedRoutes =
  (ctx: AppContext): FastifyPluginAsync =>
  async (app) => {
    app.get('/api/admin/rejected-uploads', async (req) => {
      requireRole(req, 'dinama_admin');
      const q = parse(listQuery, req.query);
      const filters = [];
      if (q.status) filters.push(eq(rejectedUploads.reviewStatus, q.status));
      if (q.companyId !== undefined) filters.push(eq(rejectedUploads.companyId, q.companyId));
      return ctx.db
        .select({
          id: rejectedUploads.id,
          companyId: rejectedUploads.companyId,
          companyName: companies.name,
          userName: users.name,
          userEmail: users.email,
          shipmentId: rejectedUploads.shipmentId,
          fileName: rejectedUploads.fileName,
          rows: rejectedUploads.rows,
          reviewStatus: rejectedUploads.reviewStatus,
          mailSentAt: rejectedUploads.mailSentAt,
          createdAt: rejectedUploads.createdAt,
        })
        .from(rejectedUploads)
        .innerJoin(companies, eq(companies.id, rejectedUploads.companyId))
        .innerJoin(users, eq(users.id, rejectedUploads.userId))
        .where(filters.length > 0 ? and(...filters) : undefined)
        .orderBy(desc(rejectedUploads.createdAt), desc(rejectedUploads.id))
        .limit(q.limit)
        .offset(q.offset);
    });

    app.patch('/api/admin/rejected-uploads/:id', async (req) => {
      requireRole(req, 'dinama_admin');
      const actor = actorOf(req);
      const { id } = parse(idParam, req.params);
      const { reviewStatus } = parse(patchBody, req.body);
      const [row] = await ctx.db.select().from(rejectedUploads).where(eq(rejectedUploads.id, id));
      if (!row) throw notFound('Archivo rechazado no encontrado');
      await ctx.db.update(rejectedUploads).set({ reviewStatus }).where(eq(rejectedUploads.id, id));
      await audit(ctx, {
        userId: actor.id,
        ip: actor.ip,
        action: 'rejected_upload.review',
        entity: 'rejected_upload',
        entityId: id,
        data: { from: row.reviewStatus, to: reviewStatus },
      });
      return { id, reviewStatus };
    });
  };
