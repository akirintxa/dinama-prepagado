import { buildSim, type Sim } from '@dinama/sim';
import { buildSimple } from '@dinama/core/testFiles';
import { optoutNumbers } from '@dinama/db';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type TestHarness } from './testApp.js';
import { formatDinamaDate, parseDinamaDate } from './services/dinamaContract.js';
import { runOptOutSyncTick } from './services/optoutSync.js';

describe('fechas de Dinama (yyyymmddHHMMss, hora de Venezuela)', () => {
  it('convierte de UTC a hora de Venezuela y de vuelta', () => {
    const d = new Date('2026-12-02T17:30:15Z'); // 1:30:15 p. m. en Caracas
    expect(formatDinamaDate(d)).toBe('20261202133015');
    expect(parseDinamaDate('20261202133015')?.toISOString()).toBe('2026-12-02T17:30:15.000Z');
  });
  it('un valor que no tiene el formato da null', () => {
    expect(parseDinamaDate('2026-12-02')).toBeNull();
    expect(parseDinamaDate(undefined)).toBeNull();
  });
});

describe.skipIf(!process.env.DATABASE_URL)('sincronizar bajas con Dinama (T54)', () => {
  let h: TestHarness;
  let sim: Sim;
  let admin: string;
  let companyId: number;
  const API_KEY = 'clave-secreta-de-dinama';

  beforeAll(async () => {
    h = await createHarness();
    sim = buildSim({ apiKey: API_KEY, dlrDelayMs: null });
    await sim.app.listen({ port: 0, host: '127.0.0.1' });
    h.ctx.config.DINAMA_API_URL = `http://127.0.0.1:${(sim.app.server.address() as { port: number }).port}`;
    h.ctx.config.DINAMA_TIMEOUT_MS = 3000;
  });
  afterAll(async () => {
    await sim.app.close();
    await h.close();
  });
  beforeEach(async () => {
    await h.reset();
    sim.behavior.mode = 'normal';
    sim.behavior.hits = 0;
    sim.behavior.optOuts = [];
    sim.behavior.apiKey = API_KEY;
    await h.seedUser({ email: 'admin@dinama.test', role: 'dinama_admin' });
    admin = (await h.login('admin@dinama.test')).cookie;
    companyId = (
      await h.request(admin, 'POST', '/api/admin/companies', {
        rif: 'J-12345678-9',
        name: 'Empresa Uno',
        serviceSid: 'SID1',
        apiKey: API_KEY,
        keyword: 'UNO',
      })
    ).json().id;
  });

  const sync = () => h.request(admin, 'POST', `/api/admin/companies/${companyId}/optout-sync`, {});
  const listed = () =>
    h.ctx.db.select().from(optoutNumbers).where(eq(optoutNumbers.companyId, companyId));

  it('guarda las bajas normalizadas, ignora lo que no es móvil de Venezuela y no repite', async () => {
    sim.behavior.optOuts = [
      { user: '+584121000001', optOutDate: '20261202100000', message: 'BAJA' },
      { user: '04141000002', optOutDate: '20261202110000', message: 'STOP' },
      { user: '+15551234567', optOutDate: '20261202110000', message: 'STOP' },
    ];
    const first = await sync();
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({ ok: true, fetched: 3, added: 2, skipped: 1 });
    const rows = await listed();
    expect(rows.map((r) => r.phone).sort()).toEqual(['584121000001', '584141000002']);
    expect(rows.every((r) => r.source === 'dinama_sync' && r.removedAt === null)).toBe(true);
    // 10:00 a. m. de Caracas = 14:00 UTC
    expect(rows.find((r) => r.phone === '584121000001')!.optedOutAt.toISOString()).toBe(
      '2026-12-02T14:00:00.000Z',
    );
    const second = await sync();
    expect(second.json()).toMatchObject({ added: 0, reactivated: 0 });
    expect(await listed()).toHaveLength(2);
  });

  it('un número que el admin quitó solo vuelve a bloquearse si la baja es posterior', async () => {
    sim.behavior.optOuts = [
      { user: '584121000001', optOutDate: '20261202100000', message: 'BAJA' },
    ];
    await sync();
    const removedAt = new Date('2026-12-02T16:00:00Z'); // después de la baja de las 14:00 UTC
    await h.ctx.db
      .update(optoutNumbers)
      .set({ removedAt })
      .where(and(eq(optoutNumbers.companyId, companyId), eq(optoutNumbers.phone, '584121000001')));
    expect((await sync()).json()).toMatchObject({ reactivated: 0 });
    expect((await listed())[0]!.removedAt).not.toBeNull();
    // Una baja nueva, posterior al retiro (13:00 en Caracas = 17:00 UTC)
    sim.behavior.optOuts = [
      { user: '584121000001', optOutDate: '20261202130000', message: 'STOP' },
    ];
    expect((await sync()).json()).toMatchObject({ reactivated: 1 });
    expect((await listed())[0]!.removedAt).toBeNull();
  });

  it('con la API key mala responde un error claro y no toca la lista', async () => {
    sim.behavior.apiKey = 'otra-clave';
    sim.behavior.optOuts = [
      { user: '584121000001', optOutDate: '20261202100000', message: 'BAJA' },
    ];
    const res = await sync();
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toMatch(/Dinama respondió 401/);
    expect(await listed()).toHaveLength(0);
    sim.behavior.apiKey = API_KEY;
  });

  it('solo un admin de Dinama puede pedir la sincronización', async () => {
    await h.seedUser({ email: 'cli@uno.test', role: 'company_admin', companyId });
    const cli = (await h.login('cli@uno.test')).cookie;
    const res = await h.request(cli, 'POST', `/api/admin/companies/${companyId}/optout-sync`, {});
    expect(res.statusCode).toBe(403);
  });

  it('la pasada automática sincroniza una vez por intervalo', async () => {
    h.ctx.config.OPTOUT_SYNC_INTERVAL_HOURS = 24;
    sim.behavior.optOuts = [
      { user: '584121000001', optOutDate: '20261202100000', message: 'BAJA' },
    ];
    expect(await runOptOutSyncTick(h.ctx)).toBe(1);
    expect(await runOptOutSyncTick(h.ctx)).toBe(0);
    expect(await listed()).toHaveLength(1);
  });

  it('un número dado de baja ya no recibe: el envío lo marca en lista negra al validar', async () => {
    sim.behavior.optOuts = [
      { user: '584121000000', optOutDate: '20261202100000', message: 'BAJA' },
    ];
    await sync();
    await h.seedUser({ email: 'cli@uno.test', role: 'company_admin', companyId });
    const cli = (await h.login('cli@uno.test')).cookie;
    const created = (
      await h.upload(
        cli,
        await buildSimple([
          ['04121000000', 'Hola'],
          ['04121000009', 'Hola'],
        ]),
      )
    ).json();
    for (let i = 0; i < 100; i++) {
      const s = (await h.request(cli, 'GET', `/api/shipments/${created.id}`)).json();
      if (s.status !== 'validating') {
        expect(s.summary).toMatchObject({ valid: 1, blacklisted: 1 });
        return;
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error('la validación no terminó');
  });
});
