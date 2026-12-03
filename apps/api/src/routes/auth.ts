import { companies, users } from '@dinama/db';
import { eq } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { AppError, badRequest, unauthorized } from '../errors.js';
import { actorOf, parse, requireUser } from '../http.js';
import { hashPassword, passwordProblem, verifyPassword } from '../password.js';
import { audit } from '../services/audit.js';
import { issueToken, notifyPasswordChanged, setPasswordWithToken } from '../services/users.js';

export const SESSION_COOKIE = 'sid';
const MAX_FAILED_ATTEMPTS = 3;

/** El simulador corre en la misma máquina (localhost) o en el contenedor `dinama-sim`. */
export function isLocalDinama(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return ['localhost', '127.0.0.1', '::1', '[::1]', 'dinama-sim'].includes(host);
  } catch {
    return false;
  }
}

export const authRoutes =
  (ctx: AppContext): FastifyPluginAsync =>
  async (app) => {
    const secure = ctx.config.APP_BASE_URL.startsWith('https');

    app.post('/api/auth/login', async (req, reply) => {
      const body = parse(
        z.object({ email: z.string().min(1), password: z.string().min(1) }),
        req.body,
      );
      const email = body.email.trim().toLowerCase();
      const [user] = await ctx.db.select().from(users).where(eq(users.email, email));
      if (!user || !user.active || !user.passwordHash) throw unauthorized();
      if (user.locked) {
        throw new AppError(
          423,
          'account_locked',
          'La cuenta está bloqueada por intentos fallidos. Recupere el acceso con "Olvidé mi contraseña".',
        );
      }
      if (!(await verifyPassword(user.passwordHash, body.password))) {
        const attempts = user.failedAttempts + 1;
        const locked = attempts >= MAX_FAILED_ATTEMPTS;
        await ctx.db
          .update(users)
          .set({ failedAttempts: attempts, locked })
          .where(eq(users.id, user.id));
        await audit(ctx, {
          userId: user.id,
          ip: req.ip,
          action: locked ? 'auth.locked' : 'auth.login_failed',
          entity: 'user',
          entityId: user.id,
        });
        if (locked) {
          throw new AppError(
            423,
            'account_locked',
            'La cuenta se bloqueó tras 3 intentos fallidos. Recupere el acceso con "Olvidé mi contraseña".',
          );
        }
        throw unauthorized();
      }
      await ctx.db
        .update(users)
        .set({ failedAttempts: 0, lastLoginAt: ctx.now() })
        .where(eq(users.id, user.id));
      const sid = await ctx.sessions.create(user.id);
      reply.setCookie(SESSION_COOKIE, sid, {
        httpOnly: true,
        sameSite: 'strict',
        secure,
        path: '/',
      });
      await audit(ctx, {
        userId: user.id,
        ip: req.ip,
        action: 'auth.login',
        entity: 'user',
        entityId: user.id,
      });
      return { ok: true };
    });

    app.post('/api/auth/logout', async (req, reply) => {
      const sid = req.cookies?.[SESSION_COOKIE];
      if (sid) await ctx.sessions.destroy(sid);
      reply.clearCookie(SESSION_COOKIE, { path: '/' });
      return { ok: true };
    });

    app.get('/api/auth/me', async (req) => {
      const user = requireUser(req);
      let company: { id: number; name: string; active: boolean; maxUsers: number } | null = null;
      if (user.companyId !== null) {
        const [c] = await ctx.db.select().from(companies).where(eq(companies.id, user.companyId));
        if (c) company = { id: c.id, name: c.name, active: c.active, maxUsers: c.maxUsers };
      }
      // Advertencia de ambiente: fuera de producción, si Dinama no es el simulador local, los envíos son reales.
      const warnRealDinama =
        ctx.config.APP_ENV !== 'production' && !isLocalDinama(ctx.config.DINAMA_API_URL);
      return {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        company,
        warnRealDinama,
      };
    });

    // Siempre responde igual para no revelar qué correos existen.
    app.post('/api/auth/forgot', async (req, reply) => {
      const body = parse(z.object({ email: z.string().min(1) }), req.body);
      const [user] = await ctx.db
        .select()
        .from(users)
        .where(eq(users.email, body.email.trim().toLowerCase()));
      if (user && user.active) {
        await issueToken(ctx, user, 'reset');
        await audit(ctx, {
          userId: user.id,
          ip: req.ip,
          action: 'auth.reset_requested',
          entity: 'user',
          entityId: user.id,
        });
      }
      return reply.status(202).send({ ok: true });
    });

    app.post('/api/auth/reset', async (req) => {
      const body = parse(z.object({ token: z.string().min(10), password: z.string() }), req.body);
      await setPasswordWithToken(ctx, body.token, body.password, req.ip);
      return { ok: true };
    });

    app.post('/api/auth/password', async (req, reply) => {
      const user = requireUser(req);
      const body = parse(z.object({ current: z.string(), next: z.string() }), req.body);
      const problem = passwordProblem(body.next);
      if (problem) throw badRequest(problem, 'weak_password');
      const [row] = await ctx.db.select().from(users).where(eq(users.id, user.id));
      if (!row?.passwordHash || !(await verifyPassword(row.passwordHash, body.current))) {
        throw badRequest('La contraseña actual no es correcta', 'wrong_password');
      }
      await ctx.db
        .update(users)
        .set({ passwordHash: await hashPassword(body.next) })
        .where(eq(users.id, user.id));
      await ctx.sessions.destroyAll(user.id);
      const sid = await ctx.sessions.create(user.id);
      reply.setCookie(SESSION_COOKIE, sid, {
        httpOnly: true,
        sameSite: 'strict',
        secure,
        path: '/',
      });
      await audit(ctx, {
        ...actorOf(req),
        userId: user.id,
        action: 'auth.password_changed',
        entity: 'user',
        entityId: user.id,
      });
      await notifyPasswordChanged(ctx, user.id, 'change');
      return { ok: true };
    });
  };
