import { buildSimple, buildTemplate } from '@dinama/core/testFiles';
import {
  companies,
  forbiddenPhrases,
  ledgerEntries,
  lotBalances,
  optoutNumbers,
  rejectedUploads,
  shipments,
  uploadRows,
} from '@dinama/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runSchedulerTick } from './services/dispatch.js';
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

  /** Espera a que se cumpla una condición (p. ej. algo que se hace en segundo plano, como el correo a soporte). */
  async function waitFor(check: () => Promise<boolean> | boolean, what: string) {
    for (let i = 0; i < 100; i++) {
      if (await check()) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`Tiempo agotado esperando: ${what}`);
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
    // El envío pasa a "rechazado" antes de mandar el correo a soporte (va aparte): se espera a que salga.
    await waitFor(
      async () => (await h.ctx.db.select().from(rejectedUploads))[0]?.mailSentAt != null,
      'el correo a soporte',
    );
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
    // El fallo del correo se registra con logError: se espera a eso para que el intento ya haya terminado.
    let mailFailed!: () => void;
    const failed = new Promise<void>((r) => (mailFailed = r));
    const prevLog = h.ctx.logError;
    h.ctx.logError = () => mailFailed();
    try {
      const created = (
        await h.upload(cli, await buildSimple([['0412-1234567', 'una estafa']]))
      ).json();
      const done = await waitDone(cli, created.id);
      expect(done.status).toBe('rejected');
      await failed;
    } finally {
      h.ctx.logError = prevLog;
    }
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

  it('el admin revisa los archivos rechazados y cambia su estado (RF-44, 46)', async () => {
    await h.request(admin, 'POST', '/api/admin/forbidden-phrases', { phrase: 'premio' });
    const created = (
      await h.upload(cli, await buildSimple([['0412-1234567', 'gana un premio']]))
    ).json();
    await waitDone(cli, created.id);
    const list = (await h.request(admin, 'GET', '/api/admin/rejected-uploads')).json();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ reviewStatus: 'pending', companyId });
    expect(list[0].rows[0].rowNumber).toBeDefined();
    const upd = await h.request(admin, 'PATCH', `/api/admin/rejected-uploads/${list[0].id}`, {
      reviewStatus: 'false_positive',
    });
    expect(upd.json().reviewStatus).toBe('false_positive');
    const pending = (
      await h.request(admin, 'GET', '/api/admin/rejected-uploads?status=pending')
    ).json();
    expect(pending).toHaveLength(0);
    expect(
      (
        await h.request(admin, 'PATCH', '/api/admin/rejected-uploads/99999', {
          reviewStatus: 'contacted',
        })
      ).statusCode,
    ).toBe(404);
    expect((await h.request(cli, 'GET', '/api/admin/rejected-uploads')).statusCode).toBe(403);
    expect(
      (
        await h.request(cli, 'PATCH', `/api/admin/rejected-uploads/${list[0].id}`, {
          reviewStatus: 'confirmed',
        })
      ).statusCode,
    ).toBe(403);
  });

  it('el cliente descarta un envío no confirmado: desaparece de la lista y no se puede volver a usar', async () => {
    const created = (await h.upload(cli, await buildSimple([['0412-1234567', 'Hola']]))).json();
    expect((await waitDone(cli, created.id)).status).toBe('ready');
    const res = await h.request(cli, 'POST', `/api/shipments/${created.id}/discard`, {});
    expect(res.statusCode).toBe(200);
    expect((await h.request(cli, 'GET', '/api/shipments')).json()).toHaveLength(0);
    const again = await h.request(cli, 'POST', `/api/shipments/${created.id}/confirm`, {});
    expect(again.statusCode).toBeGreaterThanOrEqual(400);
    const twice = await h.request(cli, 'POST', `/api/shipments/${created.id}/discard`, {});
    expect(twice.statusCode).toBe(409);
    expect(twice.json().error.code).toBe('cannot_discard');
    expect((await h.request(cli, 'POST', '/api/shipments/99999/discard', {})).statusCode).toBe(404);
  });

  it('los envíos sin confirmar se descartan solos pasadas 24 horas', async () => {
    const created = (await h.upload(cli, await buildSimple([['0412-1234567', 'Hola']]))).json();
    await waitDone(cli, created.id);
    // createdAt lo pone la base de datos con su reloj: se retrocede ahí para simular el paso del tiempo.
    const ago = (hours: number) => new Date(h.ctx.now().getTime() - hours * 3600_000);
    await h.ctx.db
      .update(shipments)
      .set({ createdAt: ago(23) })
      .where(eq(shipments.id, created.id));
    await runSchedulerTick(h.ctx);
    expect((await h.request(cli, 'GET', '/api/shipments')).json()).toHaveLength(1);
    await h.ctx.db
      .update(shipments)
      .set({ createdAt: ago(25) })
      .where(eq(shipments.id, created.id));
    await runSchedulerTick(h.ctx);
    expect((await h.request(cli, 'GET', '/api/shipments')).json()).toHaveLength(0);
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

  describe('confirmar, cobrar y cancelar (B2)', () => {
    const rowsOf = (n: number, text = 'Hola') =>
      Array.from({ length: n }, (_, i): [string, string] => [`0412${String(1000000 + i)}`, text]);
    async function ready(file: Buffer, cookie = cli) {
      const created = (await h.upload(cookie, file)).json();
      const done = await waitDone(cookie, created.id);
      expect(done.status).toBe('ready');
      return done as { id: number; summary: Record<string, string | number> };
    }
    const balance = async (cookie = cli) => (await h.request(cookie, 'GET', '/api/balance')).json();
    const confirm = (id: number, body: unknown = {}, cookie = cli) =>
      h.request(cookie, 'POST', `/api/shipments/${id}/confirm`, body);

    it('al confirmar debita el costo, queda agendado y se ve como reservado', async () => {
      const before = await balance();
      const s = await ready(await buildSimple(rowsOf(10)));
      const res = await confirm(s.id);
      expect(res.statusCode).toBe(200);
      expect(res.json().totalBs).toBe(s.summary.costBs);
      const after = await balance();
      expect(Number(before.availableBs) - Number(after.availableBs)).toBeCloseTo(
        Number(s.summary.costBs),
        4,
      );
      expect(after.reservedBs).toBe(s.summary.costBs);
      const sh = (await h.request(cli, 'GET', `/api/shipments/${s.id}`)).json();
      expect(sh.status).toBe('scheduled');
      expect(sh.billedSegments).toBe(10);
      const entries = await h.ctx.db
        .select()
        .from(ledgerEntries)
        .where(eq(ledgerEntries.type, 'debit'));
      expect(entries.length).toBeGreaterThan(0);
      expect(entries.every((e) => e.amountBs.startsWith('-') && e.shipmentId === s.id)).toBe(true);
    });

    it('no se puede confirmar dos veces ni en paralelo: solo se cobra una', async () => {
      const s = await ready(await buildSimple(rowsOf(5)));
      const [a, b] = await Promise.all([confirm(s.id), confirm(s.id)]);
      expect([a.statusCode, b.statusCode].sort()).toEqual([200, 409]);
      const debits = await h.ctx.db
        .select()
        .from(ledgerEntries)
        .where(eq(ledgerEntries.type, 'debit'));
      const total = debits.reduce((acc, e) => acc + Math.abs(Number(e.amountBs)), 0);
      expect(total).toBeCloseTo(Number(s.summary.costBs), 4);
    });

    it('rechaza el envío completo si el saldo no alcanza, sin cobrar nada (RF-26)', async () => {
      await h.ctx.db.update(lotBalances).set({ balanceBs: '3.0000' });
      const s = await ready(await buildSimple(rowsOf(10)));
      expect(s.summary.sufficient).toBe(false);
      const res = await confirm(s.id);
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('insufficient_balance');
      expect(res.json().error.shortfallSegments).toBeGreaterThan(0);
      expect((await balance()).availableBs).toBe('3.0000');
      const sh = (await h.request(cli, 'GET', `/api/shipments/${s.id}`)).json();
      expect(sh.status).toBe('ready');
    });

    it('con sobregiro permite saldo negativo hasta el límite (RF-27)', async () => {
      await h.ctx.db.update(lotBalances).set({ balanceBs: '3.0000' });
      await h.ctx.db.update(companies).set({ overdraftLimitBs: '10.0000' });
      const s1 = await ready(await buildSimple(rowsOf(4)));
      expect(s1.summary.sufficient).toBe(true);
      expect((await confirm(s1.id)).statusCode).toBe(200);
      expect(Number((await balance()).availableBs)).toBeLessThan(0);
      // el margen ya casi se usó: otro envío grande no entra
      const s2 = await ready(await buildSimple(rowsOf(10)));
      expect((await confirm(s2.id)).json().error.code).toBe('insufficient_balance');
    });

    it('exige aceptar el cobro por segmentos y permite incluir duplicados', async () => {
      const long = 'x'.repeat(200); // 2 segmentos
      const s = await ready(
        await buildSimple([
          ['0412-1111111', long],
          ['0412-1111111', long],
        ]),
      );
      expect(s.summary.requiresSegmentAcceptance).toBe(true);
      // QA-003: el resumen trae el costo con los duplicados incluidos, el doble de lo que cuesta sin ellos
      const withDup = s.summary.withDuplicates as unknown as {
        costBs: string;
        balanceAfterBs: string;
      };
      expect(Number(withDup.costBs)).toBeCloseTo(Number(s.summary.costBs) * 2, 3);
      expect(Number(withDup.balanceAfterBs)).toBeLessThan(Number(s.summary.balanceAfterBs));
      const no = await confirm(s.id);
      expect(no.statusCode).toBe(400);
      expect(no.json().error.code).toBe('segments_not_accepted');
      const ok = await confirm(s.id, { acceptSegments: true, includeDuplicates: true });
      expect(ok.statusCode).toBe(200);
      expect(ok.json().segments).toBe(4); // 2 + 2 del duplicado
    });

    it('valida la fecha de agenda: no pasada y máximo 30 días (RF-47)', async () => {
      const s = await ready(await buildSimple(rowsOf(2)));
      const past = await confirm(s.id, { scheduledAt: '2026-12-01T10:00' });
      expect(past.json().error.code).toBe('schedule_in_past');
      const far = await confirm(s.id, { scheduledAt: '2027-01-15T10:00' });
      expect(far.json().error.code).toBe('schedule_too_far');
      const ok = await confirm(s.id, { scheduledAt: '2026-12-20T09:30' });
      expect(ok.statusCode).toBe(200);
      const sh = (await h.request(cli, 'GET', `/api/shipments/${s.id}`)).json();
      expect(sh.scheduledAt).toBe('2026-12-20T13:30:00.000Z'); // 09:30 en Caracas
    });

    it('cancelar devuelve exactamente lo cobrado y deja el envío suspendido (RF-29)', async () => {
      const before = await balance();
      const s = await ready(await buildSimple(rowsOf(8)));
      await confirm(s.id);
      const res = await h.request(cli, 'POST', `/api/shipments/${s.id}/cancel`);
      expect(res.statusCode).toBe(200);
      expect(res.json().refundedBs).toBe(s.summary.costBs);
      const after = await balance();
      expect(after.availableBs).toBe(before.availableBs);
      expect(after.reservedBs).toBe('0.0000');
      const sh = (await h.request(cli, 'GET', `/api/shipments/${s.id}`)).json();
      expect(sh.status).toBe('suspended');
      const again = await h.request(cli, 'POST', `/api/shipments/${s.id}/cancel`);
      expect(again.json().error.code).toBe('cannot_cancel');
      const refunds = await h.ctx.db
        .select()
        .from(ledgerEntries)
        .where(eq(ledgerEntries.type, 'refund'));
      expect(refunds.length).toBeGreaterThan(0);
      // La lista informa lo devuelto para mostrar el costo neto.
      const row = (await h.request(cli, 'GET', '/api/shipments'))
        .json()
        .find((x: { id: number }) => x.id === s.id);
      expect(row.refundedBs).toBe(s.summary.costBs);
      expect(row.billedBs).toBe(s.summary.costBs);
    });

    it('no confirma si la empresa está inactiva y no toca envíos de otra empresa', async () => {
      const s = await ready(await buildSimple(rowsOf(2)));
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
      expect((await confirm(s.id, {}, cookie2)).statusCode).toBe(404);
      expect((await h.request(cookie2, 'POST', `/api/shipments/${s.id}/cancel`)).statusCode).toBe(
        404,
      );
      await h.request(admin, 'PATCH', `/api/admin/companies/${companyId}`, { active: false });
      const res = await confirm(s.id);
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe('company_inactive');
    });
  });
});
