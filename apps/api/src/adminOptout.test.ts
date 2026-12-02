import { optoutNumbers } from '@dinama/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type TestHarness } from './testApp.js';

describe.skipIf(!process.env.DATABASE_URL)('administrar la lista negra (RF-39, 40)', () => {
  let h: TestHarness;
  let admin: string;
  let companyId: number;

  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(async () => {
    await h.close();
  });
  beforeEach(async () => {
    await h.reset();
    await h.seedUser({ email: 'admin@dinama.test', role: 'dinama_admin' });
    admin = (await h.login('admin@dinama.test')).cookie;
    companyId = (
      await h.request(admin, 'POST', '/api/admin/companies', {
        rif: 'J-12345678-9',
        name: 'Empresa Uno',
        serviceSid: 'SID1',
        apiKey: 'clave',
        keyword: 'UNO',
      })
    ).json().id;
  });

  const add = (phone: string) =>
    h.request(admin, 'POST', '/api/admin/optouts', { companyId, phone });
  const list = (qs = '') => h.request(admin, 'GET', `/api/admin/optouts${qs}`);

  it('agrega un número normalizado, lo lista y rechaza repetirlo', async () => {
    const res = await add('0412-1000001');
    expect(res.statusCode).toBe(201);
    expect(res.json().phone).toBe('584121000001');
    const l = (await list()).json();
    expect(l.total).toBe(1);
    expect(l.rows[0]).toMatchObject({
      phone: '584121000001',
      companyName: 'Empresa Uno',
      source: 'manual',
    });
    expect((await add('584121000001')).statusCode).toBe(409);
  });

  it('rechaza un teléfono que no es móvil de Venezuela', async () => {
    const res = await add('+15551234567');
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('invalid_phone');
  });

  it('quitar no borra: lo oculta del listado y se puede volver a agregar', async () => {
    const id = (await add('04121000001')).json().id;
    expect((await h.request(admin, 'POST', `/api/admin/optouts/${id}/remove`, {})).statusCode).toBe(
      200,
    );
    expect((await list()).json().total).toBe(0);
    expect((await list('?includeRemoved=true')).json().total).toBe(1);
    const again = await add('04121000001');
    expect(again.statusCode).toBe(201);
    expect(again.json().id).toBe(id);
    const [row] = await h.ctx.db.select().from(optoutNumbers).where(eq(optoutNumbers.id, id));
    expect(row!.removedAt).toBeNull();
  });

  it('carga masiva: cuenta nuevos, repetidos e inválidos', async () => {
    await add('04121000001');
    const res = await h.request(admin, 'POST', '/api/admin/optouts/bulk', {
      companyId,
      phones: '04121000001\n04141000002, 04141000002;abc\n+15551234567',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ added: 1, reactivated: 0, already: 1, invalidCount: 2 });
    expect((await list()).json().total).toBe(2);
  });

  it('busca por número', async () => {
    await add('04121000001');
    await add('04141000002');
    const l = (await list('?search=1000001')).json();
    expect(l.total).toBe(1);
    expect(l.rows[0].phone).toBe('584121000001');
  });

  it('la búsqueda entiende el formato local y rechaza texto sin dígitos (QA-008)', async () => {
    await add('04141230010');
    await add('04121000001');
    for (const q of ['0414123', '4141230010', '+58 414-123']) {
      const l = (await list(`?search=${encodeURIComponent(q)}`)).json();
      expect(l.total, q).toBe(1);
      expect(l.rows[0].phone).toBe('584141230010');
    }
    const bad = await list('?search=abc');
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe('invalid_search');
  });

  it('solo el administrador de Dinama puede usarla', async () => {
    await h.seedUser({ email: 'cli@uno.test', role: 'company_admin', companyId });
    const cli = (await h.login('cli@uno.test')).cookie;
    expect((await h.request(cli, 'GET', '/api/admin/optouts')).statusCode).toBe(403);
    expect(
      (await h.request(cli, 'POST', '/api/admin/optouts', { companyId, phone: '04121000001' }))
        .statusCode,
    ).toBe(403);
  });
});
