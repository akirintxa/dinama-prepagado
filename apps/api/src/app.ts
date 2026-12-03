import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import Fastify, { type FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { companies, users } from '@dinama/db';
import { ZodError } from 'zod';
import type { AppContext } from './context.js';
import { AppError } from './errors.js';
import { describeZodError } from './http.js';
import { authRoutes, SESSION_COOKIE } from './routes/auth.js';
import { adminCompanyRoutes } from './routes/adminCompanies.js';
import { adminCatalogRoutes } from './routes/adminCatalog.js';
import { adminFinanceRoutes } from './routes/adminFinance.js';
import { companyRoutes } from './routes/company.js';
import { adminForbiddenRoutes } from './routes/adminForbidden.js';
import { adminOptoutRoutes } from './routes/adminOptout.js';
import { adminRejectedRoutes } from './routes/adminRejected.js';
import { shipmentRoutes } from './routes/shipments.js';
import { webhookRoutes } from './routes/webhooks.js';

export function buildApp(ctx: AppContext): FastifyInstance {
  const app = Fastify({
    logger: process.env.NODE_ENV === 'test' ? false : { redact: ['req.headers.cookie'] },
    trustProxy: ctx.config.TRUST_PROXY,
  });
  app.register(cookie);
  app.register(multipart, {
    limits: { fileSize: ctx.config.MAX_UPLOAD_MB * 1024 * 1024, files: 1, fields: 10 },
  });
  app.decorateRequest('user', null);

  app.addHook('onRequest', async (req) => {
    const sid = req.cookies?.[SESSION_COOKIE];
    if (!sid) return;
    const session = await ctx.sessions.get(sid);
    if (!session) return;
    const [row] = await ctx.db.select().from(users).where(eq(users.id, session.userId));
    if (!row || !row.active || row.locked) return;
    req.user = {
      id: row.id,
      email: row.email,
      name: row.name,
      role: row.role,
      companyId: row.companyId,
    };
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof AppError) {
      return reply
        .status(err.status)
        .send({ error: { code: err.code, message: err.message, ...err.extra } });
    }
    if (err instanceof ZodError) {
      return reply
        .status(400)
        .send({ error: { code: 'invalid_input', message: describeZodError(err) } });
    }
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500) {
      return reply
        .status(status)
        .send({ error: { code: 'bad_request', message: (err as Error).message } });
    }
    req.log.error({ err }, 'Error no controlado');
    return reply.status(500).send({ error: { code: 'internal', message: 'Error interno' } });
  });

  app.get('/health', async () => ({ status: 'ok' }));

  app.register(authRoutes(ctx));
  app.register(adminCompanyRoutes(ctx));
  app.register(adminCatalogRoutes(ctx));
  app.register(adminFinanceRoutes(ctx));
  app.register(companyRoutes(ctx));
  app.register(adminForbiddenRoutes(ctx));
  app.register(adminOptoutRoutes(ctx));
  app.register(adminRejectedRoutes(ctx));
  app.register(shipmentRoutes(ctx));
  app.register(webhookRoutes(ctx));

  // Empresas inactivas pueden entrar, pero no enviar (RF-9); se expone en /api/auth/me.
  void companies;
  return app;
}
