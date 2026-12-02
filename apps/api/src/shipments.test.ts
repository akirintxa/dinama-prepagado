import { buildSimple, buildTemplate } from '@dinama/core/testFiles';
import { forbiddenPhrases, optoutNumbers, rejectedUploads, uploadRows } from '@dinama/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type TestHarness } from './testApp.js';

describe.skipIf(!process.env.DATABASE_URL)('API de envíos: cargar y validar (rebanada B1)', () => {
  let h: TestHarness;
  let admin: string;
  let companyId: number;
  let cli: string;
  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(() => h.close());
  beforeEach(async () => {
    await h.reset();
    await h.seedUser({ email: 'admin@dinama.test', role: 'dinama_admin' });
    admin = (await h.login('admin@dinama.test')).cookie;
    const post = (url: string, body: unknown) => h.request(admin, 'POST', url, body);
    companyId = (
      await post('/api/admin/companies', {
        rif: 'J-12345678-9',
        name: 'Empresa Uno',
        serviceSid: 'SID1',
        apiKey: 'clave-secreta-de-dinama',
        keyword: 'UNO',
      })
    ).json().id;
    await post('/api/admin/bcv/sync', {});
    for (const operator of ['digitel', 'movistar', 'movilnet'])
      await post('/api/admin/tariffs', { operator, rateBs: '1.0436', validFrom: '2026-12-02' });
    const productId = (
      await post('/api/admin/products', { name: 'Bolsa 15.000', volume: 15000, priceUsd: '458' })
    ).json().id;
    await post('/api/admin/recharges', { companyId, productId, reference: 'REF-1' });
    await h.seedUser({ email: 'cli@uno.test', role: 'company_admin', companyId });
    cli = (await h.login('cli@uno.test')).cookie;
  });

  async function waitDone(cookie: string, id: number) {
    for (let i = 0; i < 100; i++) {
      const s = (await h.request(cookie, 'GET', `/api/shipments/${id}`)).json();
      if (s.status !== 'validating') return s;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error('La validación no terminó');
  }

  it('sube un Excel válido y deja el resumen con costo y saldo resultante', async () => {
    const file = await buildSimple(
      [
        ['0412-1234567', 'Hola uno'],
        ['04141234568', 'Hola dos'],
        ['0412-1234567', 'Repetido'],
        ['123', 'Teléfono malo'],
      ],
      '',
    );
    const res = await h.upload(cli, file, 'clientes.xlsx', { category: 'Cobranza' });
    expect(res.statusCode).toBe(202);
    const created = res.json();
    expect(created.status).toBe('validating');
    expect(created.filePath).toBeUndefined();
    expect(created.externalRef).toMatch(/^ENV-20261202-/);

    const done = await waitDone(cli, created.id);
    expect(done.status).toBe('ready');
    expect(done.summary).toMatchObject({
      templateType: 'envio_push_simple',
      valid: 2,
      invalid: 1,
      duplicates: 1,
      sufficient: true,
    });
    expect(done.summary.preview).toHaveLength(2);
    expect(Number(done.summary.costBs)).toBeGreaterThan(0);

    const dup = (
      await h.request(cli, 'GET', `/api/shipments/${created.id}/rows?state=duplicate`)
    ).json();
    expect(dup).toHaveLength(1);
    const bad = (
      await h.request(cli, 'GET', `/api/shipments/${created.id}/rows?state=invalid`)
    ).json();
    expect(bad[0].reason).toBeTruthy();

    const list = (await h.request(cli, 'GET', '/api/shipments')).json();
    expect(list).toHaveLength(1);
    expect(list[0].responsible).toBe('cli@uno.test');
  });

  it('acepta la plantilla con datos #dato1# y marca los números en lista negra', async () => {
    await h.ctx.db.insert(optoutNumbers).values({
      companyId,
      phone: '584121234567',
      optedOutAt: new Date(),
      source: 'manual',
    });
    const file = await buildTemplate('Hola #dato1#', [
      ['0412-1234567', 'Ana'],
      ['0424-7654321', 'Luis'],
    ]);
    const created = (await h.upload(cli, file)).json();
    const done = await waitDone(cli, created.id);
    expect(done.status).toBe('ready');
    expect(done.summary).toMatchObject({ valid: 1, blacklisted: 1 });
  });

  it('rechaza el archivo completo con una frase prohibida, sin cobrar, y avisa a soporte', async () => {
    const add = await h.request(admin, 'POST', '/api/admin/forbidden-phrases', {
      phrase: 'Gana dinero fácil',
    });
    expect(add.statusCode).toBe(201);
    expect(
      (
        await h.request(admin, 'POST', '/api/admin/forbidden-phrases', {
          phrase: 'gana dinero facil',
        })
      ).statusCode,
    ).toBe(409);

    const file = await buildSimple([
      ['0412-1234567', 'Hola'],
      ['0414-1234568', 'GANA DINERO FÁCIL hoy'],
    ]);
    const created = (await h.upload(cli, file)).json();
    const done = await waitDone(cli, created.id);
    expect(done.status).toBe('rejected');
    expect(done.summary.totalHits).toBe(1);
    expect(await h.ctx.db.select().from(uploadRows)).toHaveLength(0);
    const rej = await h.ctx.db.select().from(rejectedUploads);
    expect(rej).toHaveLength(1);
    expect(rej[0]!.reviewStatus).toBe('pending');
    expect(rej[0]!.mailSentAt).not.toBeNull();
    expect(
      h.mails.some((m) => m.to === h.ctx.config.SUPPORT_EMAIL && /rechazado/i.test(m.subject)),
    ).toBe(true);
  });

  it('si el correo a soporte falla, el rechazo igual queda registrado', async () => {
    await h.ctx.db.insert(forbiddenPhrases).values({ phrase: 'estafa', normalized: 'estafa' });
    h.mailState.fail = true;
    const created = (
      await h.upload(cli, await buildSimple([['0412-1234567', 'una estafa']]))
    ).json();
    const done = await waitDone(cli, created.id);
    expect(done.status).toBe('rejected');
    const [rej] = await h.ctx.db.select().from(rejectedUploads);
    expect(rej!.mailSentAt).toBeNull();
  });

  it('falla con un mensaje claro si no es la plantilla de Dinama', async () => {
    const created = (await h.upload(cli, Buffer.from('esto no es un excel'))).json();
    const done = await waitDone(cli, created.id);
    expect(done.status).toBe('failed');
    expect(done.errorMessage).toBeTruthy();
  });

  it('rechaza archivos que no son .xlsx, vacíos o demasiado grandes', async () => {
    const file = await buildSimple([['0412-1234567', 'Hola']]);
    expect((await h.upload(cli, file, 'datos.csv')).statusCode).toBe(400);
    expect((await h.upload(cli, Buffer.alloc(0))).statusCode).toBe(400);
    const big = await h.upload(cli, Buffer.alloc(2 * 1024 * 1024, 1));
    expect(big.statusCode).toBe(400);
    expect(big.json().error.code).toBe('file_too_large');
  });

  it('no permite repetir el identificador del envío', async () => {
    const file = await buildSimple([['0412-1234567', 'Hola']]);
    expect((await h.upload(cli, file, 'a.xlsx', { externalRef: 'MI-ENVIO' })).statusCode).toBe(202);
    const again = await h.upload(cli, file, 'b.xlsx', { externalRef: 'MI-ENVIO' });
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe('external_ref_taken');
  });

  it('una empresa inactiva no puede cargar envíos nuevos (RF-9)', async () => {
    await h.request(admin, 'PATCH', `/api/admin/companies/${companyId}`, { active: false });
    const res = await h.upload(cli, await buildSimple([['0412-1234567', 'Hola']]));
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('company_inactive');
  });

  it('aislamiento: otra empresa no ve el envío, y el admin Dinama no carga', async () => {
    const created = (await h.upload(cli, await buildSimple([['0412-1234567', 'Hola']]))).json();
    await waitDone(cli, created.id);
    const other = (
      await h.request(admin, 'POST', '/api/admin/companies', {
        rif: 'J-99999999-9',
        name: 'Empresa Dos',
        serviceSid: 'SID2',
        apiKey: 'otra-clave-secreta',
        keyword: 'DOS',
      })
    ).json().id;
    await h.seedUser({ email: 'x@dos.test', role: 'company_admin', companyId: other });
    const cookie2 = (await h.login('x@dos.test')).cookie;
    expect((await h.request(cookie2, 'GET', `/api/shipments/${created.id}`)).statusCode).toBe(404);
    expect((await h.request(cookie2, 'GET', `/api/shipments/${created.id}/rows`)).statusCode).toBe(
      404,
    );
    expect((await h.request(cookie2, 'GET', '/api/shipments')).json()).toHaveLength(0);
    expect((await h.upload(admin, await buildSimple([['0412-1234567', 'Hola']]))).statusCode).toBe(
      403,
    );
    expect((await h.upload(null, await buildSimple([['0412-1234567', 'Hola']]))).statusCode).toBe(
      401,
    );
  });

  it('solo el admin Dinama administra las frases prohibidas', async () => {
    expect((await h.request(cli, 'GET', '/api/admin/forbidden-phrases')).statusCode).toBe(403);
    const id = (
      await h.request(admin, 'POST', '/api/admin/forbidden-phrases', { phrase: 'premio' })
    ).json().id;
    const off = await h.request(admin, 'PATCH', `/api/admin/forbidden-phrases/${id}`, {
      active: false,
    });
    expect(off.json().active).toBe(false);
    // desactivada: ya no rechaza
    const created = (await h.upload(cli, await buildSimple([['0412-1234567', 'premio']]))).json();
    expect((await waitDone(cli, created.id)).status).toBe('ready');
  });
});
