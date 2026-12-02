import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createDb, createPool } from '@dinama/db';
import { Redis } from 'ioredis';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import type { AppContext } from './context.js';
import type { Mailer, MailMessage } from './mail.js';
import { hashPassword } from './password.js';
import { SessionStore } from './sessions.js';
import { users } from '@dinama/db';

export const TEST_KEY = 'a'.repeat(64);
export const PASSWORD = 'Clave-Segura-123';

export interface TestHarness {
  app: FastifyInstance;
  ctx: AppContext;
  mails: MailMessage[];
  mailState: { fail: boolean };
  clock: { now: Date };
  fetchResult: { value: unknown | Error };
  close(): Promise<void>;
  reset(): Promise<void>;
  /** Crea un usuario con clave ya establecida y devuelve la cookie de una sesión iniciada. */
  login(email: string, password?: string): Promise<{ cookie: string; res: LightMyRequestResponse }>;
  seedUser(input: {
    email: string;
    name?: string;
    role: 'dinama_admin' | 'company_admin' | 'company_user';
    companyId?: number | null;
  }): Promise<number>;
  /** Sube un archivo como multipart/form-data a /api/shipments. */
  upload(
    cookie: string | null,
    file: Buffer,
    fileName?: string,
    fields?: Record<string, string>,
  ): Promise<LightMyRequestResponse>;
  request(
    cookie: string | null,
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    url: string,
    payload?: unknown,
  ): Promise<LightMyRequestResponse>;
}

let migrated = false;

export async function createHarness(): Promise<TestHarness> {
  const baseRedis = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';
  const config = loadConfig({
    DATABASE_URL: process.env.DATABASE_URL!,
    REDIS_URL: `${baseRedis.replace(/\/\d+$/, '')}/15`,
    SECRET_ENCRYPTION_KEY: TEST_KEY,
    APP_BASE_URL: 'http://localhost:5173',
    UPLOAD_DIR: mkdtempSync(path.join(tmpdir(), 'dinama-uploads-')),
    MAX_UPLOAD_MB: '1',
  });
  if (!migrated) {
    execFileSync('pnpm', ['--filter', '@dinama/db', 'migrate'], { stdio: 'pipe' });
    migrated = true;
  }
  const pool = createPool(config.DATABASE_URL);
  const redis = new Redis(config.REDIS_URL);
  const mails: MailMessage[] = [];
  const mailState = { fail: false };
  const mailer: Mailer = {
    send: async (m) => {
      if (mailState.fail) throw new Error('SMTP caído');
      mails.push(m);
    },
  };
  const clock = { now: new Date('2026-12-02T15:00:00Z') }; // miércoles 2026-12-02 en Caracas
  const fetchResult: { value: unknown | Error } = { value: { promedio: 52.1234 } };
  const ctx: AppContext = {
    config,
    db: createDb(pool),
    redis,
    sessions: new SessionStore(redis, 1800),
    mailer,
    now: () => clock.now,
    fetchJson: async () => {
      if (fetchResult.value instanceof Error) throw fetchResult.value;
      return fetchResult.value;
    },
  };
  const app = buildApp(ctx);
  await app.ready();

  const reset = async () => {
    const conn = await pool.getConnection();
    try {
      await conn.query('SET FOREIGN_KEY_CHECKS = 0');
      const [tables] = await conn.query(
        "SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name NOT LIKE '\\_\\_drizzle%'",
      );
      for (const row of tables as Array<{ t: string }>)
        await conn.query(`TRUNCATE TABLE \`${row.t}\``);
      await conn.query('SET FOREIGN_KEY_CHECKS = 1');
    } finally {
      conn.release();
    }
    await redis.flushdb();
    mails.length = 0;
    mailState.fail = false;
    clock.now = new Date('2026-12-02T15:00:00Z');
    fetchResult.value = { promedio: 52.1234 };
  };

  const seedUser: TestHarness['seedUser'] = async ({ email, name, role, companyId }) => {
    const [res] = await ctx.db.insert(users).values({
      email,
      name: name ?? email,
      role,
      companyId: companyId ?? null,
      passwordHash: await hashPassword(PASSWORD),
    });
    return res.insertId;
  };

  const request: TestHarness['request'] = (cookie, method, url, payload) =>
    app.inject({
      method,
      url,
      payload: payload as object | undefined,
      headers: cookie ? { cookie } : {},
    });

  const upload: TestHarness['upload'] = (cookie, file, fileName = 'envio.xlsx', fields = {}) => {
    const boundary = '----dinama-test-boundary';
    const parts: Buffer[] = [];
    for (const [k, v] of Object.entries(fields))
      parts.push(
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`),
      );
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${fileName}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
      ),
      file,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    );
    return app.inject({
      method: 'POST',
      url: '/api/shipments',
      payload: Buffer.concat(parts),
      headers: {
        'content-type': `multipart/form-data; boundary=${boundary}`,
        ...(cookie ? { cookie } : {}),
      },
    });
  };

  return {
    app,
    ctx,
    upload,
    mails,
    mailState,
    clock,
    fetchResult,
    reset,
    seedUser,
    request,
    async login(email, password = PASSWORD) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email, password },
      });
      const raw = res.cookies.find((c) => c.name === 'sid');
      return { cookie: raw ? `sid=${raw.value}` : '', res };
    },
    async close() {
      await app.close();
      await pool.end();
      redis.disconnect();
    },
  };
}
