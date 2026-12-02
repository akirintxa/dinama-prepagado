import { companies, ledgerEntries, lotBalances, lots, passwordTokens, users } from '@dinama/db';
import { and, eq, inArray, like, or, sql } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { encryptSecret, randomToken } from '../crypto.js';
import { badRequest, conflict, mailFailed, notFound } from '../errors.js';
import { actorOf, parse, requireRole } from '../http.js';
import { audit } from '../services/audit.js';
import { companyBalance } from '../services/finance.js';
import {
  activeUserCount,
  createUser,
  issueToken,
  publicUser,
  setUserActive,
} from '../services/users.js';

type CompanyRow = typeof companies.$inferSelect;

export function publicCompany(c: CompanyRow) {
  const { apiKeyEnc, ...rest } = c;
  return {
    ...rest,
    hasApiKey: apiKeyEnc !== '',
    webhookPath: `/webhooks/dinama/${c.webhookToken}`,
  };
}

const money = z.string().regex(/^\d+(\.\d{1,4})?$/, 'Monto inválido');

const companyFields = {
  rif: z.string().trim().min(3).max(20),
  name: z.string().trim().min(2).max(200),
  contact: z.string().trim().max(200),
  serviceSid: z.string().trim().min(1).max(64),
  keyword: z.string().trim().max(64),
  active: z.boolean(),
  maxUsers: z.number().int().min(1).max(3),
  overdraftLimitBs: money,
};

export const adminCompanyRoutes =
  (ctx: AppContext): FastifyPluginAsync =>
  async (app) => {
    const admin = (req: Parameters<typeof requireRole>[0]) => requireRole(req, 'dinama_admin');

    app.get('/api/admin/companies', async (req) => {
      admin(req);
      const q = parse(
        z.object({ search: z.string().optional(), active: z.enum(['true', 'false']).optional() }),
        req.query,
      );
      const filters = [];
      if (q.search) {
        const s = `%${q.search}%`;
        filters.push(
          or(like(companies.name, s), like(companies.rif, s), like(companies.keyword, s)),
        );
      }
      if (q.active) filters.push(eq(companies.active, q.active === 'true'));
      const rows = await ctx.db
        .select()
        .from(companies)
        .where(and(...filters))
        .orderBy(companies.name);
      const balances = await ctx.db
        .select({
          companyId: lotBalances.companyId,
          total: sql<string>`SUM(${lotBalances.balanceBs})`,
        })
        .from(lotBalances)
        .groupBy(lotBalances.companyId);
      const counts = await ctx.db
        .select({ companyId: users.companyId, n: sql<number>`COUNT(*)` })
        .from(users)
        .where(eq(users.active, true))
        .groupBy(users.companyId);
      return rows.map((c) => ({
        ...publicCompany(c),
        balanceBs: balances.find((b) => b.companyId === c.id)?.total ?? '0.0000',
        activeUsers: Number(counts.find((n) => n.companyId === c.id)?.n ?? 0),
      }));
    });

    app.post('/api/admin/companies', async (req, reply) => {
      const user = admin(req);
      const body = parse(
        z.object({
          ...companyFields,
          contact: companyFields.contact.default(''),
          keyword: companyFields.keyword.default(''),
          active: companyFields.active.default(true),
          maxUsers: companyFields.maxUsers.default(2),
          overdraftLimitBs: companyFields.overdraftLimitBs.default('0'),
          apiKey: z.string().trim().max(500).optional(),
          admin: z.object({ email: z.string().email(), name: z.string().trim().min(2) }).optional(),
        }),
        req.body,
      );
      const [dup] = await ctx.db
        .select({ id: companies.id })
        .from(companies)
        .where(eq(companies.rif, body.rif));
      if (dup) throw conflict('Ya existe una empresa con ese RIF', 'rif_taken');
      const [res] = await ctx.db.insert(companies).values({
        rif: body.rif,
        name: body.name,
        contact: body.contact,
        serviceSid: body.serviceSid,
        apiKeyEnc: body.apiKey ? encryptSecret(body.apiKey, ctx.config.SECRET_ENCRYPTION_KEY) : '',
        keyword: body.keyword,
        active: body.active,
        maxUsers: body.maxUsers,
        overdraftLimitBs: body.overdraftLimitBs,
        webhookToken: randomToken(24),
      });
      await audit(ctx, {
        ...actorOf(req),
        action: 'company.create',
        entity: 'company',
        entityId: res.insertId,
        data: { rif: body.rif, name: body.name },
      });
      let adminInviteSent: boolean | undefined;
      if (body.admin) {
        const created = await createUser(
          ctx,
          {
            companyId: res.insertId,
            email: body.admin.email,
            name: body.admin.name,
            role: 'company_admin',
          },
          actorOf(req),
        );
        adminInviteSent = created.inviteSent;
      }
      const [company] = await ctx.db.select().from(companies).where(eq(companies.id, res.insertId));
      void user;
      return reply.status(201).send({ ...publicCompany(company!), adminInviteSent });
    });

    app.get('/api/admin/companies/:id', async (req) => {
      admin(req);
      const { id } = parse(z.object({ id: z.coerce.number().int() }), req.params);
      const [company] = await ctx.db.select().from(companies).where(eq(companies.id, id));
      if (!company) throw notFound('Empresa no encontrada');
      return {
        ...publicCompany(company),
        activeUsers: await activeUserCount(ctx, id),
        balance: await companyBalance(ctx, id),
      };
    });

    app.patch('/api/admin/companies/:id', async (req) => {
      admin(req);
      const { id } = parse(z.object({ id: z.coerce.number().int() }), req.params);
      const body = parse(
        z
          .object({ ...companyFields, apiKey: z.string().trim().max(500) })
          .partial()
          .strict(),
        req.body,
      );
      const [company] = await ctx.db.select().from(companies).where(eq(companies.id, id));
      if (!company) throw notFound('Empresa no encontrada');
      if (body.maxUsers !== undefined && body.maxUsers < (await activeUserCount(ctx, id))) {
        throw badRequest(
          'El máximo no puede ser menor que los usuarios activos de la empresa',
          'max_users_below_active',
        );
      }
      if (body.rif && body.rif !== company.rif) {
        const [dup] = await ctx.db
          .select({ id: companies.id })
          .from(companies)
          .where(eq(companies.rif, body.rif));
        if (dup) throw conflict('Ya existe una empresa con ese RIF', 'rif_taken');
      }
      const { apiKey, ...rest } = body;
      await ctx.db
        .update(companies)
        .set({
          ...rest,
          ...(apiKey ? { apiKeyEnc: encryptSecret(apiKey, ctx.config.SECRET_ENCRYPTION_KEY) } : {}),
        })
        .where(eq(companies.id, id));
      await audit(ctx, {
        ...actorOf(req),
        action: 'company.update',
        entity: 'company',
        entityId: id,
        data: { fields: Object.keys(rest), apiKeyChanged: Boolean(apiKey) },
      });
      const [updated] = await ctx.db.select().from(companies).where(eq(companies.id, id));
      return publicCompany(updated!);
    });

    // Solo se borra una empresa sin actividad (sin recargas ni movimientos); con actividad se desactiva.
    // Sus usuarios se borran con ella y la bitácora conserva el rastro.
    app.delete('/api/admin/companies/:id', async (req, reply) => {
      admin(req);
      const { id } = parse(z.object({ id: z.coerce.number().int() }), req.params);
      const [company] = await ctx.db.select().from(companies).where(eq(companies.id, id));
      if (!company) throw notFound('Empresa no encontrada');
      const [lot] = await ctx.db.select({ id: lots.id }).from(lots).where(eq(lots.companyId, id));
      const [entry] = await ctx.db
        .select({ id: ledgerEntries.id })
        .from(ledgerEntries)
        .where(eq(ledgerEntries.companyId, id));
      if (lot || entry) {
        throw conflict(
          'La empresa tiene recargas o movimientos y no puede borrarse. Puede desactivarla.',
          'company_has_activity',
        );
      }
      const members = await ctx.db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.companyId, id));
      const memberIds = members.map((m) => m.id);
      for (const uid of memberIds) await ctx.sessions.destroyAll(uid);
      await ctx.db.transaction(async (tx) => {
        if (memberIds.length) {
          await tx.delete(passwordTokens).where(inArray(passwordTokens.userId, memberIds));
          await tx.delete(users).where(eq(users.companyId, id));
        }
        await tx.delete(companies).where(eq(companies.id, id));
      });
      await audit(ctx, {
        ...actorOf(req),
        action: 'company.delete',
        entity: 'company',
        entityId: id,
        data: { rif: company.rif, name: company.name, usersDeleted: memberIds.length },
      });
      return reply.status(204).send();
    });

    app.get('/api/admin/companies/:id/balance', async (req) => {
      admin(req);
      const { id } = parse(z.object({ id: z.coerce.number().int() }), req.params);
      return companyBalance(ctx, id);
    });

    // --- Usuarios de cualquier empresa (RF-5) ---
    app.get('/api/admin/users', async (req) => {
      admin(req);
      const q = parse(
        z.object({ companyId: z.coerce.number().int().optional(), search: z.string().optional() }),
        req.query,
      );
      const filters = [];
      if (q.companyId !== undefined) filters.push(eq(users.companyId, q.companyId));
      if (q.search)
        filters.push(or(like(users.name, `%${q.search}%`), like(users.email, `%${q.search}%`)));
      const rows = await ctx.db
        .select()
        .from(users)
        .where(and(...filters))
        .orderBy(users.name);
      return rows.map(publicUser);
    });

    app.post('/api/admin/users', async (req, reply) => {
      admin(req);
      const body = parse(
        z.object({
          companyId: z.number().int().nullable(),
          email: z.string().email(),
          name: z.string().trim().min(2).max(200),
          role: z.enum(['dinama_admin', 'company_admin', 'company_user']),
        }),
        req.body,
      );
      const created = await createUser(ctx, body, actorOf(req));
      return reply
        .status(201)
        .send({ ...publicUser(created.user), inviteSent: created.inviteSent });
    });

    app.patch('/api/admin/users/:id', async (req) => {
      admin(req);
      const { id } = parse(z.object({ id: z.coerce.number().int() }), req.params);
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
      const [user] = await ctx.db.select().from(users).where(eq(users.id, id));
      if (!user) throw notFound('Usuario no encontrado');
      if (body.role && user.companyId === null)
        throw badRequest('No se puede cambiar el rol de un admin Dinama');
      if (body.active !== undefined) await setUserActive(ctx, user, body.active);
      if (body.name !== undefined || body.role !== undefined)
        await ctx.db
          .update(users)
          .set({ name: body.name, role: body.role })
          .where(eq(users.id, id));
      await audit(ctx, {
        ...actorOf(req),
        action: 'user.update',
        entity: 'user',
        entityId: id,
        data: { fields: Object.keys(body) },
      });
      const [updated] = await ctx.db.select().from(users).where(eq(users.id, id));
      return publicUser(updated!);
    });

    // El admin no desbloquea directamente: envía el enlace de recuperación (RF-2, RF-50).
    app.post('/api/admin/users/:id/reset-link', async (req) => {
      admin(req);
      const { id } = parse(z.object({ id: z.coerce.number().int() }), req.params);
      const [user] = await ctx.db.select().from(users).where(eq(users.id, id));
      if (!user || !user.active) throw notFound('Usuario no encontrado');
      if (!(await issueToken(ctx, user, user.passwordHash ? 'reset' : 'invite')))
        throw mailFailed();
      await audit(ctx, {
        ...actorOf(req),
        action: 'user.reset_link',
        entity: 'user',
        entityId: id,
      });
      return { ok: true };
    });
  };
