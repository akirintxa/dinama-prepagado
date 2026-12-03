import { normalizePhone } from '@dinama/core';
import { companies, optoutNumbers } from '@dinama/db';
import { and, desc, eq, isNull, like, sql } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { badRequest, conflict, notFound } from '../errors.js';
import { actorOf, parse, requireRole } from '../http.js';
import { audit } from '../services/audit.js';
import { syncCompanyOptOuts } from '../services/optoutSync.js';

const idParam = z.object({ id: z.coerce.number().int().positive() });
const listQuery = z.object({
  companyId: z.coerce.number().int().positive().optional(),
  search: z.string().trim().max(20).optional(),
  /** Por defecto solo los números bloqueados hoy; con `true` también los que se quitaron. */
  includeRemoved: z.enum(['true', 'false']).default('false'),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  offset: z.coerce.number().int().min(0).default(0),
});
const addBody = z.object({
  companyId: z.number().int().positive(),
  phone: z.string().trim().min(1),
});
const bulkBody = z.object({
  companyId: z.number().int().positive(),
  /** Un número por línea (o separados por coma o punto y coma). */
  phones: z.string().min(1).max(2_000_000),
});

/** Lista negra (opt-out) por empresa: la administra Dinama (RF-39, 40). Quitar un número no lo borra: queda con fecha de retiro. */
export const adminOptoutRoutes =
  (ctx: AppContext): FastifyPluginAsync =>
  async (app) => {
    const admin = (req: Parameters<typeof requireRole>[0]) => requireRole(req, 'dinama_admin');

    async function companyOr404(id: number) {
      const [c] = await ctx.db
        .select({ id: companies.id })
        .from(companies)
        .where(eq(companies.id, id));
      if (!c) throw notFound('Empresa no encontrada');
    }

    app.get('/api/admin/optouts', async (req) => {
      admin(req);
      const q = parse(listQuery, req.query);
      const filters = [];
      if (q.companyId !== undefined) filters.push(eq(optoutNumbers.companyId, q.companyId));
      if (q.search) {
        // Los números se guardan como 58414…; quien busca puede escribir 0414… o solo parte del número.
        let digits = q.search.replace(/\D/g, '');
        if (digits === '')
          throw badRequest('Escribe al menos un dígito para buscar', 'invalid_search');
        if (digits.startsWith('0')) digits = `58${digits.slice(1)}`;
        filters.push(like(optoutNumbers.phone, `%${digits}%`));
      }
      if (q.includeRemoved !== 'true') filters.push(isNull(optoutNumbers.removedAt));
      const where = filters.length > 0 ? and(...filters) : undefined;
      const [{ total }] = (await ctx.db
        .select({ total: sql<number>`COUNT(*)` })
        .from(optoutNumbers)
        .where(where)) as [{ total: number }];
      const rows = await ctx.db
        .select({
          id: optoutNumbers.id,
          companyId: optoutNumbers.companyId,
          companyName: companies.name,
          phone: optoutNumbers.phone,
          optedOutAt: optoutNumbers.optedOutAt,
          source: optoutNumbers.source,
          removedAt: optoutNumbers.removedAt,
        })
        .from(optoutNumbers)
        .innerJoin(companies, eq(companies.id, optoutNumbers.companyId))
        .where(where)
        .orderBy(desc(optoutNumbers.optedOutAt), desc(optoutNumbers.id))
        .limit(q.limit)
        .offset(q.offset);
      return { total: Number(total), rows };
    });

    // Agrega un número a mano.
    app.post('/api/admin/optouts', async (req, reply) => {
      admin(req);
      const actor = actorOf(req);
      const body = parse(addBody, req.body);
      await companyOr404(body.companyId);
      const p = normalizePhone(body.phone);
      if (!p.ok)
        throw badRequest(
          'Teléfono inválido: use un móvil de Venezuela, por ejemplo 04121234567',
          'invalid_phone',
        );
      const [row] = await ctx.db
        .select()
        .from(optoutNumbers)
        .where(and(eq(optoutNumbers.companyId, body.companyId), eq(optoutNumbers.phone, p.phone)));
      if (row && row.removedAt === null)
        throw conflict('Ese número ya está en la lista negra de la empresa', 'optout_exists');
      let id: number;
      if (row) {
        await ctx.db
          .update(optoutNumbers)
          .set({ removedAt: null, optedOutAt: ctx.now(), source: 'manual' })
          .where(eq(optoutNumbers.id, row.id));
        id = row.id;
      } else {
        const [res] = await ctx.db.insert(optoutNumbers).values({
          companyId: body.companyId,
          phone: p.phone,
          optedOutAt: ctx.now(),
          source: 'manual',
        });
        id = res.insertId;
      }
      await audit(ctx, {
        userId: actor.id,
        ip: actor.ip,
        action: 'optout.add',
        entity: 'optout',
        entityId: id,
        data: { companyId: body.companyId, phone: p.phone },
      });
      return reply.status(201).send({ id, phone: p.phone });
    });

    // Carga inicial de una lista de números (uno por línea).
    app.post('/api/admin/optouts/bulk', async (req) => {
      admin(req);
      const actor = actorOf(req);
      const body = parse(bulkBody, req.body);
      await companyOr404(body.companyId);
      const tokens = body.phones
        .split(/[\n\r,;]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const valid = new Set<string>();
      const invalid: string[] = [];
      for (const t of tokens) {
        const p = normalizePhone(t);
        if (p.ok) valid.add(p.phone);
        else invalid.push(t);
      }
      let added = 0;
      let reactivated = 0;
      let already = 0;
      const now = ctx.now();
      for (const phone of valid) {
        const [row] = await ctx.db
          .select()
          .from(optoutNumbers)
          .where(and(eq(optoutNumbers.companyId, body.companyId), eq(optoutNumbers.phone, phone)));
        if (!row) {
          await ctx.db
            .insert(optoutNumbers)
            .values({ companyId: body.companyId, phone, optedOutAt: now, source: 'initial_load' });
          added += 1;
        } else if (row.removedAt !== null) {
          await ctx.db
            .update(optoutNumbers)
            .set({ removedAt: null, optedOutAt: now, source: 'initial_load' })
            .where(eq(optoutNumbers.id, row.id));
          reactivated += 1;
        } else already += 1;
      }
      await audit(ctx, {
        userId: actor.id,
        ip: actor.ip,
        action: 'optout.bulk',
        entity: 'company',
        entityId: body.companyId,
        data: { added, reactivated, already, invalid: invalid.length },
      });
      return {
        added,
        reactivated,
        already,
        invalid: invalid.slice(0, 50),
        invalidCount: invalid.length,
      };
    });

    // Quita un número de la lista negra (queda registrado con su fecha de retiro).
    app.post('/api/admin/optouts/:id/remove', async (req) => {
      admin(req);
      const actor = actorOf(req);
      const { id } = parse(idParam, req.params);
      const [row] = await ctx.db.select().from(optoutNumbers).where(eq(optoutNumbers.id, id));
      if (!row) throw notFound('Número no encontrado');
      if (row.removedAt !== null) return { id, removedAt: row.removedAt };
      const removedAt = ctx.now();
      await ctx.db.update(optoutNumbers).set({ removedAt }).where(eq(optoutNumbers.id, id));
      await audit(ctx, {
        userId: actor.id,
        ip: actor.ip,
        action: 'optout.remove',
        entity: 'optout',
        entityId: id,
        data: { companyId: row.companyId, phone: row.phone },
      });
      return { id, removedAt };
    });

    // Sincroniza ahora las bajas (opt-out) de una empresa con Dinama (T54).
    app.post('/api/admin/companies/:id/optout-sync', async (req) => {
      admin(req);
      const { id } = parse(idParam, req.params);
      await companyOr404(id);
      const result = await syncCompanyOptOuts(ctx, id, actorOf(req).id);
      if (!result.ok) throw badRequest(result.error, 'optout_sync_failed');
      return result;
    });
  };
