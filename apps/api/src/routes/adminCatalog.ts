import { bcvReferenceDate, type DateKey } from '@dinama/core';
import { bcvRates, operatorRates, products } from '@dinama/db';
import { and, asc, desc, eq, isNull } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { badRequest, conflict, notFound } from '../errors.js';
import { actorOf, parse, requireRole } from '../http.js';
import { audit } from '../services/audit.js';
import { loadRateMap, rateFor, setManualRate, syncBcvToday, today } from '../services/bcv.js';
import { currentRates, OPERATORS, operatorCostView, withShare } from '../services/tariffs.js';

const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha inválida (use AAAA-MM-DD)');
const amount = z.string().regex(/^\d+(\.\d{1,8})?$/, 'Monto inválido');

export const adminCatalogRoutes =
  (ctx: AppContext): FastifyPluginAsync =>
  async (app) => {
    const admin = (req: Parameters<typeof requireRole>[0]) => requireRole(req, 'dinama_admin');

    // --- Productos de monto fijo (RF-7) ---
    app.get('/api/admin/products', async (req) => {
      admin(req);
      const { usdPerSms } = await operatorCostView(ctx);
      const rows = await ctx.db
        .select()
        .from(products)
        .where(isNull(products.deletedAt))
        .orderBy(asc(products.volume));
      return rows.map((p) => ({
        id: p.id,
        name: p.name,
        volume: p.volume,
        priceUsd: p.priceUsd,
        ...withShare(p, usdPerSms),
      }));
    });

    const productBody = z.object({
      name: z.string().trim().min(2).max(120),
      volume: z.number().int().min(1),
      priceUsd: amount,
    });

    app.post('/api/admin/products', async (req, reply) => {
      admin(req);
      const body = parse(productBody, req.body);
      const [res] = await ctx.db.insert(products).values(body);
      await audit(ctx, {
        ...actorOf(req),
        action: 'product.create',
        entity: 'product',
        entityId: res.insertId,
        data: body,
      });
      return reply.status(201).send({ id: res.insertId, ...body });
    });

    app.patch('/api/admin/products/:id', async (req) => {
      admin(req);
      const { id } = parse(z.object({ id: z.coerce.number().int() }), req.params);
      const body = parse(productBody.partial().strict(), req.body);
      const [p] = await ctx.db
        .select()
        .from(products)
        .where(and(eq(products.id, id), isNull(products.deletedAt)));
      if (!p) throw notFound('Producto no encontrado');
      await ctx.db.update(products).set(body).where(eq(products.id, id));
      await audit(ctx, {
        ...actorOf(req),
        action: 'product.update',
        entity: 'product',
        entityId: id,
        data: body,
      });
      return { id, ...body };
    });

    // Borrar solo retira el producto de las recargas nuevas; los lotes existentes conservan su precio (S13).
    app.delete('/api/admin/products/:id', async (req, reply) => {
      admin(req);
      const { id } = parse(z.object({ id: z.coerce.number().int() }), req.params);
      const [p] = await ctx.db
        .select()
        .from(products)
        .where(and(eq(products.id, id), isNull(products.deletedAt)));
      if (!p) throw notFound('Producto no encontrado');
      await ctx.db.update(products).set({ deletedAt: ctx.now() }).where(eq(products.id, id));
      await audit(ctx, {
        ...actorOf(req),
        action: 'product.delete',
        entity: 'product',
        entityId: id,
      });
      return reply.status(204).send();
    });

    // --- Tarifas de operadora en Bs, con vigencia futura (RF-8, 8a) ---
    app.get('/api/admin/tariffs', async (req) => {
      admin(req);
      const now = today(ctx);
      const current = await currentRates(ctx, now);
      const all = await ctx.db
        .select()
        .from(operatorRates)
        .orderBy(desc(operatorRates.validFrom), asc(operatorRates.operator));
      return {
        today: now,
        current: Object.fromEntries(
          OPERATORS.map((o) => [
            o,
            current[o] ? { rateBs: current[o]!.rateBs, validFrom: current[o]!.validFrom } : null,
          ]),
        ),
        scheduled: all.filter((r) => r.validFrom > now),
        history: all.filter((r) => r.validFrom <= now),
      };
    });

    app.post('/api/admin/tariffs', async (req, reply) => {
      admin(req);
      const body = parse(
        z.object({
          operator: z.enum(['digitel', 'movistar', 'movilnet']),
          rateBs: amount,
          validFrom: dateKey,
        }),
        req.body,
      );
      if (body.validFrom < today(ctx))
        throw badRequest('La vigencia no puede estar en el pasado', 'past_valid_from');
      if (Number(body.rateBs) <= 0) throw badRequest('La tarifa debe ser mayor que cero');
      const [dup] = await ctx.db
        .select({ id: operatorRates.id })
        .from(operatorRates)
        .where(
          and(
            eq(operatorRates.operator, body.operator),
            eq(operatorRates.validFrom, body.validFrom),
          ),
        );
      if (dup)
        throw conflict(
          'Ya hay una tarifa de esa operadora con esa fecha de vigencia',
          'rate_exists',
        );
      const [res] = await ctx.db
        .insert(operatorRates)
        .values({ ...body, createdBy: actorOf(req).id });
      await audit(ctx, {
        ...actorOf(req),
        action: 'tariff.create',
        entity: 'operator_rate',
        entityId: res.insertId,
        data: body,
      });
      return reply.status(201).send({ id: res.insertId, ...body });
    });

    // Costo de operadora: tarifas en Bs ponderadas por el tráfico real ÷ tasa BCV de hoy (RF-8b).
    app.get('/api/admin/operator-cost', async (req) => {
      admin(req);
      return operatorCostView(ctx);
    });

    // --- Tasa BCV (RF-10a) ---
    app.get('/api/admin/bcv', async (req) => {
      admin(req);
      const now = today(ctx);
      const rows = await ctx.db.select().from(bcvRates).orderBy(desc(bcvRates.rateDate)).limit(30);
      const reference: DateKey = bcvReferenceDate({ today: now });
      const todayRow = rows.find((r) => r.rateDate === reference) ?? null;
      return {
        today: now,
        referenceDate: reference,
        // Alerta si falta la tasa vigente: hay que cargarla a mano (S11).
        stale: todayRow === null,
        current: todayRow,
        recent: rows,
      };
    });

    app.post('/api/admin/bcv/sync', async (req) => {
      admin(req);
      const result = await syncBcvToday(ctx);
      await audit(ctx, {
        ...actorOf(req),
        action: result.ok ? 'bcv.sync' : 'bcv.sync_failed',
        entity: 'bcv_rate',
        data: result.ok ? { created: result.created } : { error: result.error },
      });
      if (!result.ok)
        throw conflict(
          `No se pudo obtener la tasa: ${result.error}. Cárguela manualmente con un motivo.`,
          'bcv_fetch_failed',
        );
      return { ...result.row, created: result.created };
    });

    app.post('/api/admin/bcv', async (req, reply) => {
      admin(req);
      const body = parse(z.object({ date: dateKey, rate: amount, reason: z.string() }), req.body);
      if (body.date > today(ctx)) throw badRequest('La fecha no puede ser futura');
      const row = await setManualRate(ctx, {
        date: body.date,
        rate: body.rate,
        reason: body.reason,
        userId: actorOf(req).id,
      });
      await audit(ctx, {
        ...actorOf(req),
        action: 'bcv.manual',
        entity: 'bcv_rate',
        entityId: row.id,
        data: { date: body.date, rate: row.rate, reason: body.reason },
      });
      return reply.status(201).send(row);
    });

    void loadRateMap;
    void rateFor;
  };
