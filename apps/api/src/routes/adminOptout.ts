import { companies } from '@dinama/db';
import { eq } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { badRequest, notFound } from '../errors.js';
import { actorOf, parse, requireRole } from '../http.js';
import { syncCompanyOptOuts } from '../services/optoutSync.js';

export const adminOptoutRoutes =
  (ctx: AppContext): FastifyPluginAsync =>
  async (app) => {
    // Sincroniza ahora las bajas (opt-out) de una empresa con Dinama (T54).
    app.post('/api/admin/companies/:id/optout-sync', async (req) => {
      requireRole(req, 'dinama_admin');
      const { id } = parse(z.object({ id: z.coerce.number().int().positive() }), req.params);
      const [company] = await ctx.db
        .select({ id: companies.id })
        .from(companies)
        .where(eq(companies.id, id));
      if (!company) throw notFound('Empresa no encontrada');
      const result = await syncCompanyOptOuts(ctx, id, actorOf(req).id);
      if (!result.ok) throw badRequest(result.error, 'optout_sync_failed');
      return result;
    });
  };
