import { users } from '@dinama/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, PASSWORD, type TestHarness } from './testApp.js';

describe.skipIf(!process.env.DATABASE_URL)('autenticación (T26-T28, T30)', () => {
  let h: TestHarness;
  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(() => h.close());
  beforeEach(async () => {
    await h.reset();
    await h.seedUser({ email: 'admin@dinama.test', role: 'dinama_admin' });
  });

  it('login válido crea sesión y /me devuelve el usuario sin secretos', async () => {
    const { cookie, res } = await h.login('Admin@Dinama.test');
    expect(res.statusCode).toBe(200);
    expect(res.headers['set-cookie']).toMatch(/HttpOnly/i);
    expect(res.headers['set-cookie']).toMatch(/SameSite=Strict/i);
    const me = await h.request(cookie, 'GET', '/api/auth/me');
    expect(me.json()).toMatchObject({
      email: 'admin@dinama.test',
      role: 'dinama_admin',
      company: null,
    });
    expect(JSON.stringify(me.json())).not.toMatch(/hash|password/i);
  });

  it('sin sesión se rechaza con 401', async () => {
    expect((await h.request(null, 'GET', '/api/auth/me')).statusCode).toBe(401);
  });

  it('clave incorrecta da 401 genérico, igual que un correo inexistente', async () => {
    const wrong = await h.login('admin@dinama.test', 'Otra-Clave-123');
    const ghost = await h.login('nadie@dinama.test');
    expect(wrong.res.statusCode).toBe(401);
    expect(ghost.res.statusCode).toBe(401);
    expect(wrong.res.json()).toEqual(ghost.res.json());
  });

  it('la sesión expira por inactividad', async () => {
    const { cookie } = await h.login('admin@dinama.test');
    const sid = cookie.replace('sid=', '');
    await h.ctx.redis.expire(`sess:${sid}`, 1);
    await new Promise((r) => setTimeout(r, 1500));
    expect((await h.request(cookie, 'GET', '/api/auth/me')).statusCode).toBe(401);
  });

  it('el tercer intento fallido bloquea la cuenta y la clave correcta ya no sirve (RF-2)', async () => {
    await h.login('admin@dinama.test', 'mala-1-mala');
    await h.login('admin@dinama.test', 'mala-2-mala');
    const third = await h.login('admin@dinama.test', 'mala-3-mala');
    expect(third.res.statusCode).toBe(423);
    expect(third.res.json().error.code).toBe('account_locked');
    const right = await h.login('admin@dinama.test');
    expect(right.res.statusCode).toBe(423);
  });

  it('un acceso correcto reinicia el contador de fallos', async () => {
    await h.login('admin@dinama.test', 'mala-1-mala');
    await h.login('admin@dinama.test', 'mala-2-mala');
    expect((await h.login('admin@dinama.test')).res.statusCode).toBe(200);
    await h.login('admin@dinama.test', 'mala-3-mala');
    await h.login('admin@dinama.test', 'mala-4-mala');
    expect((await h.login('admin@dinama.test')).res.statusCode).toBe(200);
  });

  it('recuperación: el enlace funciona una vez, desbloquea y permite entrar con la clave nueva', async () => {
    for (let i = 0; i < 3; i++) await h.login('admin@dinama.test', `mala-${i}-mala`);
    const forgot = await h.request(null, 'POST', '/api/auth/forgot', {
      email: 'admin@dinama.test',
    });
    expect(forgot.statusCode).toBe(202);
    expect(h.mails).toHaveLength(1);
    const token = /token=([\w-]+)/.exec(h.mails[0]!.text)![1]!;

    const weak = await h.request(null, 'POST', '/api/auth/reset', { token, password: 'corta' });
    expect(weak.statusCode).toBe(400);

    const ok = await h.request(null, 'POST', '/api/auth/reset', {
      token,
      password: 'Nueva-Clave-456',
    });
    expect(ok.statusCode).toBe(200);
    expect((await h.login('admin@dinama.test', 'Nueva-Clave-456')).res.statusCode).toBe(200);
    // aviso de cambio de contraseña (sin la contraseña dentro)
    expect(h.mails).toHaveLength(2);
    expect(h.mails[1]!.to).toBe('admin@dinama.test');
    expect(h.mails[1]!.subject).toContain('contraseña');
    expect(h.mails[1]!.text).not.toContain('Nueva-Clave-456');

    const again = await h.request(null, 'POST', '/api/auth/reset', {
      token,
      password: 'Otra-Clave-789',
    });
    expect(again.statusCode).toBe(400);
    expect(again.json().error.code).toBe('invalid_token');
  });

  it('el enlace vence a la hora', async () => {
    await h.request(null, 'POST', '/api/auth/forgot', { email: 'admin@dinama.test' });
    const token = /token=([\w-]+)/.exec(h.mails[0]!.text)![1]!;
    h.clock.now = new Date(h.clock.now.getTime() + 61 * 60 * 1000);
    const res = await h.request(null, 'POST', '/api/auth/reset', {
      token,
      password: 'Nueva-Clave-456',
    });
    expect(res.statusCode).toBe(400);
  });

  it('"olvidé mi contraseña" no revela si el correo existe', async () => {
    const res = await h.request(null, 'POST', '/api/auth/forgot', { email: 'nadie@dinama.test' });
    expect(res.statusCode).toBe(202);
    expect(h.mails).toHaveLength(0);
  });

  it('"olvidé mi contraseña" responde igual aunque el correo no pueda salir', async () => {
    h.mailState.fail = true;
    const res = await h.request(null, 'POST', '/api/auth/forgot', { email: 'admin@dinama.test' });
    expect(res.statusCode).toBe(202);
  });

  it('cambiar la contraseña exige la actual y cierra las otras sesiones', async () => {
    const a = await h.login('admin@dinama.test');
    const b = await h.login('admin@dinama.test');
    const bad = await h.request(a.cookie, 'POST', '/api/auth/password', {
      current: 'incorrecta-1',
      next: 'Nueva-Clave-456',
    });
    expect(bad.statusCode).toBe(400);
    const ok = await h.request(a.cookie, 'POST', '/api/auth/password', {
      current: PASSWORD,
      next: 'Nueva-Clave-456',
    });
    expect(ok.statusCode).toBe(200);
    expect((await h.request(b.cookie, 'GET', '/api/auth/me')).statusCode).toBe(401);
    expect((await h.login('admin@dinama.test', 'Nueva-Clave-456')).res.statusCode).toBe(200);
    expect(h.mails).toHaveLength(1);
    expect(h.mails[0]!.to).toBe('admin@dinama.test');
    expect(h.mails[0]!.text).not.toContain('Nueva-Clave-456');
  });

  it('si el aviso por correo falla, el cambio de contraseña igual se hace', async () => {
    const a = await h.login('admin@dinama.test');
    h.mailState.fail = true;
    const ok = await h.request(a.cookie, 'POST', '/api/auth/password', {
      current: PASSWORD,
      next: 'Nueva-Clave-456',
    });
    expect(ok.statusCode).toBe(200);
    h.mailState.fail = false;
    expect((await h.login('admin@dinama.test', 'Nueva-Clave-456')).res.statusCode).toBe(200);
  });

  it('avisa cuando el ambiente apunta a Dinama real y no es producción', async () => {
    const { cookie } = await h.login('admin@dinama.test');
    const me = async () => (await h.request(cookie, 'GET', '/api/auth/me')).json().warnRealDinama;
    const { config } = h.ctx;
    const saved = { url: config.DINAMA_API_URL, env: config.APP_ENV };
    try {
      config.APP_ENV = 'dev';
      config.DINAMA_API_URL = 'http://127.0.0.1:4010';
      expect(await me()).toBe(false);
      config.DINAMA_API_URL = 'http://dinama-sim:4010';
      expect(await me()).toBe(false);
      config.DINAMA_API_URL = 'https://api.dinama.com';
      expect(await me()).toBe(true);
      config.APP_ENV = 'production';
      expect(await me()).toBe(false);
    } finally {
      config.DINAMA_API_URL = saved.url;
      config.APP_ENV = saved.env;
    }
  });

  it('un usuario desactivado no puede entrar ni usar su sesión', async () => {
    const { cookie } = await h.login('admin@dinama.test');
    await h.ctx.db.update(users).set({ active: false }).where(eq(users.email, 'admin@dinama.test'));
    expect((await h.request(cookie, 'GET', '/api/auth/me')).statusCode).toBe(401);
    expect((await h.login('admin@dinama.test')).res.statusCode).toBe(401);
  });
});
