import { auditLog, companies, ledgerEntries, lotBalances, lots, users } from '@dinama/db';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, PASSWORD, type TestHarness } from './testApp.js';

describe.skipIf(!process.env.DATABASE_URL)('API admin y cliente (rebanada A)', () => {
  let h: TestHarness;
  let admin: string; // cookie
  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(() => h.close());
  beforeEach(async () => {
    await h.reset();
    await h.seedUser({ email: 'admin@dinama.test', role: 'dinama_admin' });
    admin = (await h.login('admin@dinama.test')).cookie;
  });

  const post = (cookie: string, url: string, body: unknown) => h.request(cookie, 'POST', url, body);

  async function newCompany(extra: Record<string, unknown> = {}) {
    const res = await post(admin, '/api/admin/companies', {
      rif: 'J-12345678-9',
      name: 'Empresa Uno',
      serviceSid: 'SID1',
      apiKey: 'clave-secreta-de-dinama',
      keyword: 'UNO',
      ...extra,
    });
    expect(res.statusCode).toBe(201);
    return res.json() as { id: number };
  }

  async function setupPricing() {
    expect((await post(admin, '/api/admin/bcv/sync', {})).statusCode).toBe(200); // 52,1234
    for (const operator of ['digitel', 'movistar', 'movilnet']) {
      await post(admin, '/api/admin/tariffs', {
        operator,
        rateBs: '1.0436',
        validFrom: '2026-12-02',
      });
    }
    const p = await post(admin, '/api/admin/products', {
      name: 'Bolsa 15.000',
      volume: 15000,
      priceUsd: '458',
    });
    return p.json().id as number;
  }

  describe('RBAC y aislamiento (T30)', () => {
    it('un cliente no puede usar rutas del admin Dinama', async () => {
      const c = await newCompany();
      await h.seedUser({ email: 'cli@uno.test', role: 'company_admin', companyId: c.id });
      const { cookie } = await h.login('cli@uno.test');
      for (const url of [
        '/api/admin/companies',
        '/api/admin/products',
        '/api/admin/tariffs',
        '/api/admin/bcv',
        '/api/admin/users',
      ]) {
        expect((await h.request(cookie, 'GET', url)).statusCode, url).toBe(403);
      }
      expect((await post(cookie, '/api/admin/recharges', {})).statusCode).toBe(403);
    });

    it('el admin Dinama no tiene saldo propio y un usuario de empresa solo ve su empresa', async () => {
      expect((await h.request(admin, 'GET', '/api/balance')).statusCode).toBe(403);
      const a = await newCompany();
      const b = await newCompany({ rif: 'J-99999999-9', name: 'Empresa Dos' });
      const pid = await setupPricing();
      await post(admin, '/api/admin/recharges', {
        companyId: a.id,
        productId: pid,
        reference: 'REF-A',
      });
      await h.seedUser({ email: 'a@uno.test', role: 'company_admin', companyId: a.id });
      await h.seedUser({ email: 'b@dos.test', role: 'company_admin', companyId: b.id });
      const balA = (
        await h.request((await h.login('a@uno.test')).cookie, 'GET', '/api/balance')
      ).json();
      const balB = (
        await h.request((await h.login('b@dos.test')).cookie, 'GET', '/api/balance')
      ).json();
      expect(balA.availableBs).not.toBe('0.0000');
      expect(balB.availableBs).toBe('0.0000');
      expect(balB.lots).toHaveLength(0);
    });

    it('un admin de empresa no ve ni modifica usuarios de otra empresa', async () => {
      const a = await newCompany();
      const b = await newCompany({ rif: 'J-99999999-9', name: 'Empresa Dos' });
      await h.seedUser({ email: 'a@uno.test', role: 'company_admin', companyId: a.id });
      const idB = await h.seedUser({ email: 'b@dos.test', role: 'company_admin', companyId: b.id });
      const { cookie } = await h.login('a@uno.test');
      const list = (await h.request(cookie, 'GET', '/api/company/users')).json() as Array<{
        email: string;
      }>;
      expect(list.map((u) => u.email)).toEqual(['a@uno.test']);
      expect(
        (await h.request(cookie, 'PATCH', `/api/company/users/${idB}`, { active: false }))
          .statusCode,
      ).toBe(404);
    });

    it('un usuario de empresa (no admin) no gestiona usuarios', async () => {
      const a = await newCompany();
      await h.seedUser({ email: 'u@uno.test', role: 'company_user', companyId: a.id });
      const { cookie } = await h.login('u@uno.test');
      expect((await h.request(cookie, 'GET', '/api/company/users')).statusCode).toBe(403);
    });
  });

  describe('empresas y usuarios (T32, T37)', () => {
    it('la API key se guarda cifrada y nunca vuelve en una respuesta', async () => {
      const c = await newCompany();
      const get = await h.request(admin, 'GET', `/api/admin/companies/${c.id}`);
      expect(JSON.stringify(get.json())).not.toContain('clave-secreta-de-dinama');
      expect(get.json().hasApiKey).toBe(true);
      const [row] = await h.ctx.db.select().from(companies).where(eq(companies.id, c.id));
      expect(row!.apiKeyEnc).not.toContain('clave-secreta');
      expect(row!.apiKeyEnc.split('.')).toHaveLength(3);
      const list = await h.request(admin, 'GET', '/api/admin/companies');
      expect(JSON.stringify(list.json())).not.toContain('apiKeyEnc');
    });

    it('rechaza un RIF repetido y un máximo de usuarios mayor a 3', async () => {
      await newCompany();
      const dup = await post(admin, '/api/admin/companies', {
        rif: 'J-12345678-9',
        name: 'Otra',
        serviceSid: 'S',
      });
      expect(dup.statusCode).toBe(409);
      const big = await post(admin, '/api/admin/companies', {
        rif: 'J-1',
        name: 'Tope',
        serviceSid: 'S',
        maxUsers: 4,
      });
      expect(big.statusCode).toBe(400);
    });

    it('los errores de validación nombran el campo en español, no por su nombre técnico (QA-004)', async () => {
      const bad = await post(admin, '/api/admin/companies', {
        rif: 'J-1',
        name: 'Sobregiro malo',
        serviceSid: 'S',
        overdraftLimitBs: 'abc',
      });
      expect(bad.statusCode).toBe(400);
      expect(bad.json().error.message).toContain('Límite de sobregiro (Bs): Monto inválido');
      expect(bad.json().error.message).not.toContain('overdraftLimitBs');
    });

    it('al crear la empresa con su admin se envía el enlace para establecer la clave', async () => {
      await newCompany({ admin: { email: 'jefe@uno.test', name: 'Jefe Uno' } });
      expect(h.mails).toHaveLength(1);
      expect(h.mails[0]!.to).toBe('jefe@uno.test');
      const token = /token=([\w-]+)/.exec(h.mails[0]!.text)![1]!;
      expect((await h.login('jefe@uno.test')).res.statusCode).toBe(401); // aún sin clave
      expect(
        (await h.request(null, 'POST', '/api/auth/reset', { token, password: PASSWORD }))
          .statusCode,
      ).toBe(200);
      expect((await h.login('jefe@uno.test')).res.statusCode).toBe(200);
    });

    it('el máximo de usuarios por defecto es 2, incluye al admin de empresa y solo el admin Dinama lo sube (hasta 3)', async () => {
      const c = await newCompany({ admin: { email: 'jefe@uno.test', name: 'Jefe Uno' } });
      await h.seedUser({ email: 'u2@uno.test', role: 'company_user', companyId: c.id });
      const token = /token=([\w-]+)/.exec(h.mails[0]!.text)![1]!;
      await h.request(null, 'POST', '/api/auth/reset', { token, password: PASSWORD });
      const { cookie } = await h.login('jefe@uno.test');
      const third = await post(cookie, '/api/company/users', {
        email: 'u3@uno.test',
        name: 'Tercero',
      });
      expect(third.statusCode).toBe(409);
      expect(third.json().error.code).toBe('max_users_reached');
      // Con máximo 2 todavía se puede pedir al admin Dinama que lo suba.
      expect(third.json().error.message).toContain('Solo el admin Dinama puede aumentarlo');
      // El admin de empresa no puede subir su propio máximo.
      expect(
        (await h.request(cookie, 'PATCH', `/api/admin/companies/${c.id}`, { maxUsers: 3 }))
          .statusCode,
      ).toBe(403);
      expect(
        (await h.request(admin, 'PATCH', `/api/admin/companies/${c.id}`, { maxUsers: 3 }))
          .statusCode,
      ).toBe(200);
      expect(
        (await post(cookie, '/api/company/users', { email: 'u3@uno.test', name: 'Tercero' }))
          .statusCode,
      ).toBe(201);
      const fourth = await post(cookie, '/api/company/users', {
        email: 'u4@uno.test',
        name: 'Cuarto',
      });
      expect(fourth.statusCode).toBe(409);
      // Con el tope de 3 no hay a quién pedirle más: el mensaje lo dice sin sugerir aumentarlo.
      const message = fourth.json().error.message as string;
      expect(message).toContain('máximo de 3 usuarios activos');
      expect(message).toContain('el máximo que admite el portal');
      expect(message).not.toContain('aumentarlo');
      // No se puede bajar el máximo por debajo de los usuarios activos.
      expect(
        (await h.request(admin, 'PATCH', `/api/admin/companies/${c.id}`, { maxUsers: 2 }))
          .statusCode,
      ).toBe(400);
    });

    it('desactivar un usuario libera un cupo y cierra su sesión', async () => {
      const c = await newCompany();
      await h.seedUser({ email: 'a@uno.test', role: 'company_admin', companyId: c.id });
      const uid = await h.seedUser({ email: 'u@uno.test', role: 'company_user', companyId: c.id });
      const user = await h.login('u@uno.test');
      expect(
        (await h.request(admin, 'PATCH', `/api/admin/users/${uid}`, { active: false })).statusCode,
      ).toBe(200);
      expect((await h.request(user.cookie, 'GET', '/api/auth/me')).statusCode).toBe(401);
      expect(
        (
          await post(admin, '/api/admin/users', {
            companyId: c.id,
            email: 'n@uno.test',
            name: 'Nuevo',
            role: 'company_user',
          })
        ).statusCode,
      ).toBe(201);
    });

    it('si el correo falla, la empresa y el usuario quedan creados y se puede reenviar la invitación', async () => {
      h.mailState.fail = true;
      const res = await post(admin, '/api/admin/companies', {
        rif: 'J-5',
        name: 'Sin correo',
        serviceSid: 'S',
        admin: { email: 'jefe@sincorreo.test', name: 'Jefe' },
      });
      expect(res.statusCode).toBe(201);
      expect(res.json().adminInviteSent).toBe(false);
      const users = (await h.request(admin, 'GET', '/api/admin/users')).json() as Array<{
        id: number;
        email: string;
        pendingPassword: boolean;
      }>;
      const jefe = users.find((u) => u.email === 'jefe@sincorreo.test')!;
      expect(jefe.pendingPassword).toBe(true);
      const again = await post(admin, `/api/admin/users/${jefe.id}/reset-link`, {});
      expect(again.statusCode).toBe(502);
      expect(again.json().error.code).toBe('mail_failed');
      h.mailState.fail = false;
      expect((await post(admin, `/api/admin/users/${jefe.id}/reset-link`, {})).statusCode).toBe(
        200,
      );
      expect(h.mails).toHaveLength(1);
    });

    it('el admin envía un enlace de restablecimiento a un usuario bloqueado', async () => {
      const c = await newCompany();
      const uid = await h.seedUser({ email: 'u@uno.test', role: 'company_user', companyId: c.id });
      for (let i = 0; i < 3; i++) await h.login('u@uno.test', `mala-${i}-mala`);
      expect((await h.login('u@uno.test')).res.statusCode).toBe(423);
      expect((await post(admin, `/api/admin/users/${uid}/reset-link`, {})).statusCode).toBe(200);
      const token = /token=([\w-]+)/.exec(h.mails.at(-1)!.text)![1]!;
      await h.request(null, 'POST', '/api/auth/reset', { token, password: 'Nueva-Clave-456' });
      expect((await h.login('u@uno.test', 'Nueva-Clave-456')).res.statusCode).toBe(200);
    });
  });

  describe('tasa BCV (T81)', () => {
    it('la consulta guarda la tasa de hoy una sola vez, con su fuente', async () => {
      const first = await post(admin, '/api/admin/bcv/sync', {});
      expect(first.json()).toMatchObject({
        rate: '52.1234',
        source: 'auto',
        rateDate: '2026-12-02',
        created: true,
      });
      h.fetchResult.value = { promedio: 99 }; // no debe volver a consultar
      const second = await post(admin, '/api/admin/bcv/sync', {});
      expect(second.json().rate).toBe('52.1234');
      expect(second.json().created).toBe(false);
    });

    it('si la fuente falla no inventa una tasa: avisa, queda "stale" y se carga a mano con motivo', async () => {
      h.fetchResult.value = new Error('timeout');
      const res = await post(admin, '/api/admin/bcv/sync', {});
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('bcv_fetch_failed');
      expect((await h.request(admin, 'GET', '/api/admin/bcv')).json()).toMatchObject({
        stale: true,
        current: null,
      });

      const noReason = await post(admin, '/api/admin/bcv', {
        date: '2026-12-02',
        rate: '50.5',
        reason: '',
      });
      expect(noReason.statusCode).toBe(400);
      const manual = await post(admin, '/api/admin/bcv', {
        date: '2026-12-02',
        rate: '50.5',
        reason: 'BCV sin publicar',
      });
      expect(manual.json()).toMatchObject({
        source: 'manual',
        reason: 'BCV sin publicar',
        rate: '50.5000',
      });
      expect((await h.request(admin, 'GET', '/api/admin/bcv')).json().stale).toBe(false);
    });

    it('rechaza respuestas inválidas de la fuente', async () => {
      for (const bad of [{}, { promedio: 0 }, { promedio: 'abc' }, null]) {
        h.fetchResult.value = bad;
        expect((await post(admin, '/api/admin/bcv/sync', {})).statusCode).toBe(409);
      }
    });
  });

  describe('productos, tarifas y costo de operadora (T33, T34)', () => {
    it('productos: crear, editar y borrar (el borrado lo retira de la lista)', async () => {
      const id = (
        await post(admin, '/api/admin/products', { name: 'Bolsa', volume: 100, priceUsd: '10' })
      ).json().id;
      expect(
        (await h.request(admin, 'PATCH', `/api/admin/products/${id}`, { priceUsd: '12.5' }))
          .statusCode,
      ).toBe(200);
      let list = (await h.request(admin, 'GET', '/api/admin/products')).json();
      expect(list[0]).toMatchObject({ id, priceUsd: '12.5000' });
      expect((await h.request(admin, 'DELETE', `/api/admin/products/${id}`)).statusCode).toBe(204);
      list = (await h.request(admin, 'GET', '/api/admin/products')).json();
      expect(list).toHaveLength(0);
    });

    it('tarifa futura: no aplica hasta su fecha; no se aceptan fechas pasadas ni repetidas', async () => {
      await post(admin, '/api/admin/tariffs', {
        operator: 'digitel',
        rateBs: '1.0',
        validFrom: '2026-12-02',
      });
      await post(admin, '/api/admin/tariffs', {
        operator: 'digitel',
        rateBs: '1.5',
        validFrom: '2026-12-10',
      });
      const t = (await h.request(admin, 'GET', '/api/admin/tariffs')).json();
      expect(t.current.digitel.rateBs).toBe('1.00000000');
      expect(t.scheduled).toHaveLength(1);
      h.clock.now = new Date('2026-12-10T16:00:00Z');
      expect(
        (await h.request(admin, 'GET', '/api/admin/tariffs')).json().current.digitel.rateBs,
      ).toBe('1.50000000');
      expect(
        (
          await post(admin, '/api/admin/tariffs', {
            operator: 'digitel',
            rateBs: '2',
            validFrom: '2026-12-01',
          })
        ).statusCode,
      ).toBe(400);
      expect(
        (
          await post(admin, '/api/admin/tariffs', {
            operator: 'digitel',
            rateBs: '2',
            validFrom: '2026-12-10',
          })
        ).statusCode,
      ).toBe(409);
    });

    it('costo de operadora y participación de Dinama del producto', async () => {
      await setupPricing(); // 3 tarifas de 1,0436 Bs; BCV 52,1234 → 0,02 USD por SMS
      const cost = (await h.request(admin, 'GET', '/api/admin/operator-cost')).json();
      expect(cost.usdPerSms).toBe('0.02002172');
      const products = (await h.request(admin, 'GET', '/api/admin/products')).json();
      expect(products[0].operatorCostUsd).toBe('300.3258'); // 0,02002172 × 15.000
      expect(products[0].shareUsd).toBe('157.6742');
    });

    it('sin tarifas o sin tasa, el costo queda sin calcular', async () => {
      const cost = (await h.request(admin, 'GET', '/api/admin/operator-cost')).json();
      expect(cost).toMatchObject({ usdPerSms: null, avgBs: null });
    });
  });

  describe('recargas y saldo (T35, T39)', () => {
    it('la recarga crea lote, asiento y saldo: Bs = USD × tasa y precio por SMS = Bs ÷ volumen', async () => {
      const c = await newCompany();
      const pid = await setupPricing();
      const res = await post(admin, '/api/admin/recharges', {
        companyId: c.id,
        productId: pid,
        reference: 'PAGO-1',
      });
      expect(res.statusCode).toBe(201);
      const body = res.json();
      expect(body).toMatchObject({
        bcvRate: '52.1234',
        amountBs: '23872.5172',
        unitPriceBs: '1.59150114',
      });
      await h.seedUser({ email: 'a@uno.test', role: 'company_admin', companyId: c.id });
      const bal = (
        await h.request((await h.login('a@uno.test')).cookie, 'GET', '/api/balance')
      ).json();
      expect(bal).toMatchObject({
        rechargedBs: '23872.5172',
        consumedBs: '0.0000',
        availableBs: '23872.5172',
        availableSms: 15000,
        reservedBs: '0.0000',
      });
    });

    it('una referencia de pago repetida se rechaza con un error claro (RF-10)', async () => {
      const c = await newCompany();
      const pid = await setupPricing();
      const body = { companyId: c.id, productId: pid, reference: 'PAGO-UNICO' };
      expect((await post(admin, '/api/admin/recharges', body)).statusCode).toBe(201);
      const again = await post(admin, '/api/admin/recharges', body);
      expect(again.statusCode).toBe(409);
      expect(again.json().error.code).toBe('reference_duplicate');
      expect(again.json().error.message).toContain('PAGO-UNICO');
      const other = await post(admin, '/api/admin/recharges', { ...body, reference: 'PAGO-OTRO' });
      expect(other.statusCode).toBe(201);
    });

    it('con peticiones simultáneas con la misma referencia solo se acredita una (QA-005)', async () => {
      const c = await newCompany();
      const pid = await setupPricing();
      const body = { companyId: c.id, productId: pid, reference: 'PAGO-CARRERA' };
      const results = await Promise.all(
        Array.from({ length: 8 }, () => post(admin, '/api/admin/recharges', body)),
      );
      const codes = results.map((r) => r.statusCode);
      expect(codes.filter((x) => x === 201)).toHaveLength(1);
      expect(codes.filter((x) => x === 409)).toHaveLength(7);
      const rows = await h.ctx.db.select().from(lots).where(eq(lots.paymentRef, 'PAGO-CARRERA'));
      expect(rows).toHaveLength(1);
    });

    it('si el pago se registra días después usa la tasa del día del pago (y el fin de semana, la del último día hábil)', async () => {
      const c = await newCompany();
      const pid = await setupPricing();
      await post(admin, '/api/admin/bcv', {
        date: '2026-12-01',
        rate: '50',
        reason: 'Carga histórica de prueba',
      });
      const early = (
        await post(admin, '/api/admin/recharges/preview', {
          companyId: c.id,
          productId: pid,
          paymentDate: '2026-12-01',
        })
      ).json();
      expect(early).toMatchObject({ bcvRate: '50.0000', bcvRateDate: '2026-12-01' });
      h.clock.now = new Date('2026-12-04T16:00:00Z');
      await post(admin, '/api/admin/bcv', {
        date: '2026-12-04',
        rate: '51',
        reason: 'Carga histórica de prueba',
      });
      h.clock.now = new Date('2026-12-06T16:00:00Z'); // domingo
      const sunday = (
        await post(admin, '/api/admin/recharges/preview', { companyId: c.id, productId: pid })
      ).json();
      expect(sunday).toMatchObject({ bcvRate: '51.0000', bcvRateDate: '2026-12-04' });
    });

    it('sin tasa BCV de la fecha no se puede recargar y se pide la carga manual', async () => {
      const c = await newCompany();
      const p = (
        await post(admin, '/api/admin/products', { name: 'Bolsa', volume: 100, priceUsd: '10' })
      ).json().id;
      const res = await post(admin, '/api/admin/recharges', {
        companyId: c.id,
        productId: p,
        reference: 'X',
      });
      expect(res.statusCode).toBe(409);
      expect(res.json().error).toMatchObject({ code: 'bcv_rate_missing', date: '2026-12-02' });
    });

    it('si la fecha no tiene tasa propia usa la última disponible anterior y lo indica', async () => {
      const c = await newCompany();
      const pid = await setupPricing();
      await post(admin, '/api/admin/bcv', {
        date: '2026-11-26',
        rate: '49',
        reason: 'Carga histórica de prueba',
      });
      const res = await post(admin, '/api/admin/recharges', {
        companyId: c.id,
        productId: pid,
        paymentDate: '2026-12-01',
        reference: 'SIN-TASA-DEL-DIA',
      });
      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({ bcvRate: '49.0000', bcvRateDate: '2026-11-26' });
      const preview = (
        await post(admin, '/api/admin/recharges/preview', {
          companyId: c.id,
          productId: pid,
          paymentDate: '2026-12-01',
        })
      ).json();
      expect(preview).toMatchObject({ bcvRateDate: '2026-11-26', bcvFallbackFrom: '2026-12-01' });
    });

    it('exige referencia, rechaza fechas futuras y productos borrados', async () => {
      const c = await newCompany();
      const pid = await setupPricing();
      expect(
        (
          await post(admin, '/api/admin/recharges', {
            companyId: c.id,
            productId: pid,
            reference: ' ',
          })
        ).statusCode,
      ).toBe(400);
      expect(
        (
          await post(admin, '/api/admin/recharges', {
            companyId: c.id,
            productId: pid,
            reference: 'R',
            paymentDate: '2026-12-03',
          })
        ).statusCode,
      ).toBe(400);
      await h.request(admin, 'DELETE', `/api/admin/products/${pid}`);
      expect(
        (
          await post(admin, '/api/admin/recharges', {
            companyId: c.id,
            productId: pid,
            reference: 'R',
          })
        ).statusCode,
      ).toBe(404);
    });

    it('borrar un producto no altera los lotes ya recargados', async () => {
      const c = await newCompany();
      const pid = await setupPricing();
      await post(admin, '/api/admin/recharges', {
        companyId: c.id,
        productId: pid,
        reference: 'R1',
      });
      await h.request(admin, 'DELETE', `/api/admin/products/${pid}`);
      const bal = (await h.request(admin, 'GET', `/api/admin/companies/${c.id}/balance`)).json();
      expect(bal.availableSms).toBe(15000);
      expect(bal.lots[0].productName).toBe('Bolsa 15.000');
    });

    it('varias recargas suman, cada lote con su precio unitario, en orden de antigüedad', async () => {
      const c = await newCompany();
      const pid = await setupPricing();
      await post(admin, '/api/admin/recharges', {
        companyId: c.id,
        productId: pid,
        reference: 'R1',
      });
      h.clock.now = new Date('2026-12-03T15:00:00Z');
      await post(admin, '/api/admin/bcv', {
        date: '2026-12-03',
        rate: '60',
        reason: 'Prueba de segundo lote',
      });
      await post(admin, '/api/admin/recharges', {
        companyId: c.id,
        productId: pid,
        reference: 'R2',
      });
      const bal = (await h.request(admin, 'GET', `/api/admin/companies/${c.id}/balance`)).json();
      expect(bal.lots.map((l: { unitPriceBs: string }) => l.unitPriceBs)).toEqual([
        '1.59150114',
        '1.83200000',
      ]);
      expect(bal.availableSms).toBe(30000);
      expect(bal.rechargedBs).toBe('51352.5172');
    });

    it('el saldo del lote coincide con la suma de sus asientos y el ledger no se puede modificar (T20, T21)', async () => {
      const c = await newCompany();
      const pid = await setupPricing();
      await post(admin, '/api/admin/recharges', {
        companyId: c.id,
        productId: pid,
        reference: 'R1',
      });
      const [sumRow] = await h.ctx.db
        .select({ s: sql<string>`SUM(amount_bs)` })
        .from(ledgerEntries);
      const [balRow] = await h.ctx.db.select({ s: sql<string>`SUM(balance_bs)` }).from(lotBalances);
      expect(sumRow!.s).toBe(balRow!.s);
      await expect(
        h.ctx.db.execute(sql`UPDATE ledger_entries SET amount_bs = 1`),
      ).rejects.toThrow();
      await expect(h.ctx.db.execute(sql`DELETE FROM ledger_entries`)).rejects.toThrow();
    });
  });

  it('la bitácora registra las acciones sensibles sin secretos (RF-38)', async () => {
    const c = await newCompany();
    const pid = await setupPricing();
    await post(admin, '/api/admin/recharges', { companyId: c.id, productId: pid, reference: 'R1' });
    const rows = (
      await h.ctx.db.execute(sql`SELECT action, data FROM audit_log ORDER BY id`)
    )[0] as unknown as Array<{ action: string; data: unknown }>;
    const actions = rows.map((r) => r.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'auth.login',
        'company.create',
        'product.create',
        'recharge.create',
        'tariff.create',
      ]),
    );
    expect(JSON.stringify(rows)).not.toContain('clave-secreta-de-dinama');
  });
  describe('borrar empresa sin actividad', () => {
    it('borra la empresa y sus usuarios, cierra sus sesiones y queda en la bitácora', async () => {
      const c = await newCompany();
      const uid = await h.seedUser({ email: 'u@uno.test', role: 'company_admin', companyId: c.id });
      const user = await h.login('u@uno.test');
      const res = await h.request(admin, 'DELETE', `/api/admin/companies/${c.id}`);
      expect(res.statusCode).toBe(204);
      expect((await h.request(admin, 'GET', `/api/admin/companies/${c.id}`)).statusCode).toBe(404);
      expect((await h.request(user.cookie, 'GET', '/api/auth/me')).statusCode).toBe(401);
      const left = await h.ctx.db.select().from(users).where(eq(users.id, uid));
      expect(left).toHaveLength(0);
      const logs = await h.ctx.db
        .select()
        .from(auditLog)
        .where(eq(auditLog.action, 'company.delete'));
      expect(logs).toHaveLength(1);
      expect(JSON.stringify(logs[0]!.data)).not.toContain('clave-secreta-de-dinama');
    });

    it('no se puede borrar una empresa con recargas: se desactiva', async () => {
      const c = await newCompany();
      const pid = await setupPricing();
      await post(admin, '/api/admin/recharges', {
        companyId: c.id,
        productId: pid,
        reference: 'R1',
      });
      const res = await h.request(admin, 'DELETE', `/api/admin/companies/${c.id}`);
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('company_has_activity');
      expect((await h.request(admin, 'GET', `/api/admin/companies/${c.id}`)).statusCode).toBe(200);
    });

    it('un cliente no puede borrar empresas', async () => {
      const c = await newCompany();
      await h.seedUser({ email: 'a@uno.test', role: 'company_admin', companyId: c.id });
      const { cookie } = await h.login('a@uno.test');
      expect((await h.request(cookie, 'DELETE', `/api/admin/companies/${c.id}`)).statusCode).toBe(
        403,
      );
    });
  });
});
