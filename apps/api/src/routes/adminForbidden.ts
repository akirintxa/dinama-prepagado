import { normalizeText } from '@dinama/core';
import { forbiddenPhrases } from '@dinama/db';
import { asc, eq } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { conflict, notFound } from '../errors.js';
import { actorOf, parse, requireRole } from '../http.js';
import { audit } from '../services/audit.js';

const createBody = z.object({ phrase: z.string().trim().min(2, 'Mínimo 2 caracteres').max(200) });
const patchBody = z.object({ active: z.boolean() });
const idParam = z.object({ id: z.coerce.number().int().positive() });

/** Lista de frases prohibidas (RF-43): la administra Dinama; un archivo con alguna se rechaza completo. */
export const adminForbiddenRoutes =
  (ctx: AppContext): FastifyPluginAsync =>
  async (app) => {
    app.get('/api/admin/forbidden-phrases', async (req) => {
      requireRole(req, 'dinama_admin');
      return ctx.db.select().from(forbiddenPhrases).orderBy(asc(forbiddenPhrases.phrase));
    });

    app.post('/api/admin/forbidden-phrases', async (req, reply) => {
      requireRole(req, 'dinama_admin');
      const actor = actorOf(req);
      const { phrase } = parse(createBody, req.body);
      const normalized = normalizeText(phrase);
      if (normalized === '') throw conflict('La frase no tiene texto válido', 'invalid_phrase');
      const [dup] = await ctx.db
        .select({ id: forbiddenPhrases.id })
        .from(forbiddenPhrases)
        .where(eq(forbiddenPhrases.normalized, normalized));
      if (dup) throw conflict('Esa frase ya está en la lista', 'phrase_exists');
      const [res] = await ctx.db
        .insert(forbiddenPhrases)
        .values({ phrase, normalized, createdBy: actor.id });
      await audit(ctx, {
        userId: actor.id,
        ip: actor.ip,
        action: 'forbidden_phrase.create',
        entity: 'forbidden_phrase',
        entityId: res.insertId,
        data: { phrase },
      });
      return reply.status(201).send({ id: res.insertId, phrase, active: true });
    });

    app.patch('/api/admin/forbidden-phrases/:id', async (req) => {
      requireRole(req, 'dinama_admin');
      const actor = actorOf(req);
      const { id } = parse(idParam, req.params);
      const { active } = parse(patchBody, req.body);
      const [row] = await ctx.db.select().from(forbiddenPhrases).where(eq(forbiddenPhrases.id, id));
      if (!row) throw notFound('Frase no encontrada');
      await ctx.db.update(forbiddenPhrases).set({ active }).where(eq(forbiddenPhrases.id, id));
      await audit(ctx, {
        userId: actor.id,
        ip: actor.ip,
        action: active ? 'forbidden_phrase.enable' : 'forbidden_phrase.disable',
        entity: 'forbidden_phrase',
        entityId: id,
        data: { phrase: row.phrase },
      });
      return { id, phrase: row.phrase, active };
    });
  };
