import type { Db } from '@dinama/db';
import type { Redis } from 'ioredis';
import type { Config } from './config.js';
import type { Mailer } from './mail.js';
import type { SessionStore } from './sessions.js';

export interface AppContext {
  config: Config;
  db: Db;
  redis: Redis;
  sessions: SessionStore;
  mailer: Mailer;
  /** Reloj inyectable para pruebas. */
  now: () => Date;
  /** GET JSON con tiempo máximo; inyectable para pruebas (tasa BCV). */
  fetchJson: (url: string, timeoutMs: number) => Promise<unknown>;
}

export interface Actor {
  id: number;
  ip: string;
}
