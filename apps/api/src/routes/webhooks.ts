import { companies } from '@dinama/db';
import { eq } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import type { AppContext } from '../context.js';
import { badRequest, notFound } from '../errors.js';
import { parseReceipt } from '../services/dinamaContract.js';
import { applyReceipt } from '../services/dispatch.js';

/** Webhook de avisos de entrega: un token secreto por empresa en la URL (plan, DLR). */
export const webhookRoutes =
  (ctx: AppContext): FastifyPluginAsync =>
  async (app) => {
    app.post('/webhooks/dinama/:token', async (req) => {
      const { token } = req.params as { token: string };
      const [company] = await ctx.db
        .select()
        .from(companies)
        .where(eq(companies.webhookToken, token));
      if (!company) throw notFound('Webhook no encontrado');
      const items = Array.isArray(req.body) ? req.body : [req.body];
      let updated = 0;
      for (const item of items) {
        const receipt = parseReceipt(item);
        if (!receipt) throw badRequest('Aviso de entrega inválido', 'invalid_receipt');
        if (receipt.serviceSid !== null && receipt.serviceSid !== company.serviceSid)
          throw badRequest('El serviceSID no corresponde a la empresa', 'service_sid_mismatch');
        if ((await applyReceipt(ctx, receipt, company.id)) === 'updated') updated += 1;
      }
      // Se responde enseguida: Dinama no debe reintentar por mensajes que ya estaban en estado final.
      return { status: 'ack', updated };
    });
  };
