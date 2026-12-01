import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { actorOf, parse, requireRole } from '../http.js';
import { listRecharges, previewRecharge, registerRecharge } from '../services/finance.js';

const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha inválida (use AAAA-MM-DD)');
const rechargeBody = z.object({
  companyId: z.number().int(),
  productId: z.number().int(),
  paymentDate: dateKey.optional(),
  reference: z.string().trim().max(120).default(''),
});

export const adminFinanceRoutes =
  (ctx: AppContext): FastifyPluginAsync =>
  async (app) => {
    app.get('/api/admin/recharges', async (req) => {
      requireRole(req, 'dinama_admin');
      const q = parse(z.object({ companyId: z.coerce.number().int().optional() }), req.query);
      return listRecharges(ctx, q.companyId);
    });

    // Vista previa: tasa BCV, saldo en Bs y precio por SMS, sin guardar nada.
    app.post('/api/admin/recharges/preview', async (req) => {
      requireRole(req, 'dinama_admin');
      return previewRecharge(ctx, parse(rechargeBody, req.body));
    });

    app.post('/api/admin/recharges', async (req, reply) => {
      requireRole(req, 'dinama_admin');
      const body = parse(rechargeBody, req.body);
      return reply.status(201).send(await registerRecharge(ctx, body, actorOf(req)));
    });
  };
