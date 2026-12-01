import { users } from '@dinama/db';
import { and, eq } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { badRequest, mailFailed, notFound } from '../errors.js';
import { actorOf, parse, requireCompanyId, requireRole } from '../http.js';
import { audit } from '../services/audit.js';
import { companyBalance, listRecharges } from '../services/finance.js';
import { createUser, issueToken, publicUser, setUserActive } from '../services/users.js';

export const companyRoutes =
  (ctx: AppContext): FastifyPluginAsync =>
  async (app) => {
    app.get('/api/balance', async (req) => companyBalance(ctx, requireCompanyId(req)));

    app.get('/api/recharges', async (req) => {
      const rows = await listRecharges(ctx, requireCompanyId(req));
      return rows.map((l) => ({
        id: l.id,
        productName: l.productName,
        volume: l.volume,
        paymentDate: l.paymentDate,
        paymentRef: l.paymentRef,
        amountBs: l.amountBs,
        unitPriceBs: l.unitPriceBs,
        createdAt: l.createdAt,
      }));
    });

    // --- Usuarios de la propia empresa (admin de empresa, RF-5) ---
    const companyAdminOnly = (req: Parameters<typeof requireRole>[0]) => {
      requireRole(req, 'company_admin');
      return requireCompanyId(req);
    };

    app.get('/api/company/users', async (req) => {
      const companyId = companyAdminOnly(req);
      const rows = await ctx.db
        .select()
        .from(users)
        .where(eq(users.companyId, companyId))
        .orderBy(users.name);
      return rows.map(publicUser);
    });

    app.post('/api/company/users', async (req, reply) => {
      const companyId = companyAdminOnly(req);
      const body = parse(
        z.object({
          email: z.string().email(),
          name: z.string().trim().min(2).max(200),
          role: z.enum(['company_admin', 'company_user']).default('company_user'),
        }),
        req.body,
      );
      const created = await createUser(ctx, { ...body, companyId }, actorOf(req));
      return reply
        .status(201)
        .send({ ...publicUser(created.user), inviteSent: created.inviteSent });
    });

    const ownUser = async (req: Parameters<typeof requireRole>[0], idParam: unknown) => {
      const companyId = companyAdminOnly(req);
      const { id } = parse(z.object({ id: z.coerce.number().int() }), idParam);
      const [user] = await ctx.db
        .select()
        .from(users)
        .where(and(eq(users.id, id), eq(users.companyId, companyId)));
      if (!user) throw notFound('Usuario no encontrado');
      return user;
    };

    app.patch('/api/company/users/:id', async (req) => {
      const user = await ownUser(req, req.params);
      const body = parse(
        z
          .object({
            name: z.string().trim().min(2).max(200),
            role: z.enum(['company_admin', 'company_user']),
            active: z.boolean(),
          })
          .partial()
          .strict(),
        req.body,
      );
      if (
        user.id === req.user!.id &&
        (body.active === false || (body.role && body.role !== 'company_admin'))
      ) {
        throw badRequest('No puede desactivarse ni quitarse el rol de administrador a sí mismo');
      }
      if (body.active !== undefined) await setUserActive(ctx, user, body.active);
      if (body.name !== undefined || body.role !== undefined)
        await ctx.db
          .update(users)
          .set({ name: body.name, role: body.role })
          .where(eq(users.id, user.id));
      await audit(ctx, {
        ...actorOf(req),
        action: 'user.update',
        entity: 'user',
        entityId: user.id,
        data: { fields: Object.keys(body) },
      });
      const [updated] = await ctx.db.select().from(users).where(eq(users.id, user.id));
      return publicUser(updated!);
    });

    app.post('/api/company/users/:id/reset-link', async (req) => {
      const user = await ownUser(req, req.params);
      if (!user.active) throw notFound('Usuario no encontrado');
      if (!(await issueToken(ctx, user, user.passwordHash ? 'reset' : 'invite')))
        throw mailFailed();
      await audit(ctx, {
        ...actorOf(req),
        action: 'user.reset_link',
        entity: 'user',
        entityId: user.id,
      });
      return { ok: true };
    });
  };
