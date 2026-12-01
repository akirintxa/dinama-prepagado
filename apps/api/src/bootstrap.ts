import { createDb, createPool } from '@dinama/db';
import { Redis } from 'ioredis';
import { loadConfig, type Config } from './config.js';
import type { AppContext } from './context.js';
import { createSmtpMailer } from './mail.js';
import { SessionStore } from './sessions.js';

async function fetchJson(url: string, timeoutMs: number): Promise<unknown> {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Dinama-Prepago/1.0', Accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`La fuente respondió con código ${res.status}`);
  return res.json();
}

export function createContext(config: Config = loadConfig()) {
  const pool = createPool(config.DATABASE_URL);
  const redis = new Redis(config.REDIS_URL, { maxRetriesPerRequest: 3 });
  const ctx: AppContext = {
    config,
    db: createDb(pool),
    redis,
    sessions: new SessionStore(redis, config.SESSION_IDLE_MINUTES * 60),
    mailer: createSmtpMailer(config),
    now: () => new Date(),
    fetchJson,
  };
  return {
    ctx,
    close: async () => {
      await pool.end();
      redis.disconnect();
    },
  };
}
