import type { Redis } from 'ioredis';
import { randomToken } from './crypto.js';

export interface SessionData {
  userId: number;
}

/** Sesiones en Redis con expiración por inactividad (sliding). */
export class SessionStore {
  constructor(
    private readonly redis: Redis,
    private readonly idleSeconds: number,
  ) {}

  async create(userId: number): Promise<string> {
    const sid = randomToken(32);
    await this.redis.set(
      `sess:${sid}`,
      JSON.stringify({ userId } satisfies SessionData),
      'EX',
      this.idleSeconds,
    );
    await this.redis.sadd(`usersess:${userId}`, sid);
    return sid;
  }

  async get(sid: string): Promise<SessionData | null> {
    const raw = await this.redis.get(`sess:${sid}`);
    if (!raw) return null;
    await this.redis.expire(`sess:${sid}`, this.idleSeconds);
    return JSON.parse(raw) as SessionData;
  }

  async destroy(sid: string): Promise<void> {
    const data = await this.get(sid);
    await this.redis.del(`sess:${sid}`);
    if (data) await this.redis.srem(`usersess:${data.userId}`, sid);
  }

  /** Cierra todas las sesiones de un usuario (cambio o recuperación de clave, desactivación). */
  async destroyAll(userId: number): Promise<void> {
    const sids = await this.redis.smembers(`usersess:${userId}`);
    if (sids.length > 0) await this.redis.del(...sids.map((s) => `sess:${s}`));
    await this.redis.del(`usersess:${userId}`);
  }
}
