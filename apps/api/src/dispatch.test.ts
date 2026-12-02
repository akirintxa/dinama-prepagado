import { buildSim, type Sim } from '@dinama/sim';
import { buildSimple } from '@dinama/core/testFiles';
import { companies, ledgerEntries, messages, optoutNumbers, shipments } from '@dinama/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type TestHarness } from './testApp.js';
import { createServer } from 'node:http';
import { MAX_BLOCK_MESSAGES, sendBatch, splitBlocks } from './services/dinamaClient.js';
import { runSchedulerTick } from './services/dispatch.js';

describe('bloques del cliente de Dinama (T48)', () => {
  const mk = (n: number, text = 'Hola') =>
    Array.from({ length: n }, (_, i) => ({ messageId: `S1-R${i}`, phone: '584121234567', text }));
  it('un envío de 25.000 se parte en 3 bloques de hasta 10.000', () => {
    const blocks = splitBlocks(mk(25_000));
    expect(blocks.map((b) => b.length)).toEqual([MAX_BLOCK_MESSAGES, MAX_BLOCK_MESSAGES, 5_000]);
  });
  it('los mensajes largos se parten por tamaño aunque no lleguen a 10.000', () => {
    const blocks = splitBlocks(mk(3000, 'x'.repeat(1900)), 10_000, 2 * 1024 * 1024);
    expect(blocks.length).toBeGreaterThan(2);
    for (const b of blocks)
      expect(Buffer.byteLength(JSON.stringify(b))).toBeLessThanOrEqual(2 * 1024 * 1024);
  });
});

describe('error HTTP de Dinama', () => {
  it('un 403 no se reintenta y deja un extracto de la respuesta para diagnosticar', async () => {
    const server = createServer((_req, res) => {
      res.statusCode = 403;
      res.end('{"message":"Forbidden"}');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;
    try {
      const r = await sendBatch(
        { baseUrl: `http://127.0.0.1:${port}`, apiKey: 'k', serviceSid: 's', timeoutMs: 2000 },
        [{ messageId: 'S1-R1', phone: '584121234567', text: 'Hola' }],
      );
      expect(r).toEqual({
        kind: 'api_error',
        detail: 'Dinama respondió 403',
        diagnostic: '{"message":"Forbidden"}',
      });
    } finally {
      server.close();
    }
  });
});

describe.skipIf(!process.env.DATABASE_URL)('despacho a Dinama (rebanada B3)', () => {
  let h: TestHarness;
  let sim: Sim;
  let admin: string;
  let cli: string;
  let companyId: number;
  const API_KEY = 'clave-secreta-de-dinama';

  beforeAll(async () => {
    h = await createHarness();
    sim = buildSim({ apiKey: API_KEY, dlrDelayMs: null });
    await sim.app.listen({ port: 0, host: '127.0.0.1' });
    const addr = sim.app.server.address() as { port: number };
    h.ctx.config.DINAMA_API_URL = `http://127.0.0.1:${addr.port}`;
    h.ctx.config.DISPATCH_RETRY_DELAYS_MS = '1,1';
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
    sim.received.length = 0;
    await h.seedUser({ email: 'admin@dinama.test', role: 'dinama_admin' });
    admin = (await h.login('admin@dinama.test')).cookie;
    const post = (url: string, body: unknown) => h.request(admin, 'POST', url, body);
    companyId = (
      await post('/api/admin/companies', {
        rif: 'J-12345678-9',
        name: 'Empresa Uno',
        serviceSid: 'SID1',
        apiKey: API_KEY,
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

  const balance = async () => (await h.request(cli, 'GET', '/api/balance')).json();

  async function confirmed(n: number, body: Record<string, unknown> = {}) {
    const rows = Array.from({ length: n }, (_, i): [string, string] => [
      `0412${String(1000000 + i)}`,
      'Hola',
    ]);
    const created = (await h.upload(cli, await buildSimple(rows))).json();
    for (let i = 0; i < 100; i++) {
      const s = (await h.request(cli, 'GET', `/api/shipments/${created.id}`)).json();
      if (s.status !== 'validating') break;
      await new Promise((r) => setTimeout(r, 50));
    }
    const res = await h.request(cli, 'POST', `/api/shipments/${created.id}/confirm`, body);
    expect(res.statusCode).toBe(200);
    return created.id as number;
  }
  const shipmentOf = async (id: number) =>
    (await h.ctx.db.select().from(shipments).where(eq(shipments.id, id)))[0]!;
  const byStatus = async (id: number) => {
    const rows = await h.ctx.db.select().from(messages).where(eq(messages.shipmentId, id));
    return rows.reduce<Record<string, number>>((acc, m) => {
      acc[m.status] = (acc[m.status] ?? 0) + 1;
      return acc;
    }, {});
  };

  it('el envío agendado no sale antes de su hora y sale a su hora con todos los mensajes Enviados', async () => {
    const id = await confirmed(10, { scheduledAt: '2026-12-03T09:00' });
    expect(await runSchedulerTick(h.ctx)).toBe(0);
    expect((await shipmentOf(id)).status).toBe('scheduled');
    expect(sim.received).toHaveLength(0);

    h.clock.now = new Date('2026-12-03T13:00:05Z'); // 09:00:05 en Caracas
    expect(await runSchedulerTick(h.ctx)).toBe(1);
    expect((await shipmentOf(id)).status).toBe('sent');
    expect(await byStatus(id)).toEqual({ sent: 10 });
    expect(sim.received).toHaveLength(1);
    expect(sim.received[0]!.serviceSID).toBe('SID1');
    expect(sim.received[0]!.messageIds).toHaveLength(10);
    expect(new Set(sim.received[0]!.messageIds).size).toBe(10);
    const after = await balance();
    expect(after.reservedBs).toBe('0.0000');
    expect(Number(after.consumedBs)).toBeGreaterThan(0);
  });

  it('manda a Dinama el formato real: recipient, message y messageId, con acuse y sin sendDate', async () => {
    await confirmed(2);
    const raw: unknown[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      raw.push({ url: String(url), headers: init?.headers, body: JSON.parse(String(init?.body)) });
      return real(url, init);
    }) as typeof fetch;
    try {
      await runSchedulerTick(h.ctx);
    } finally {
      globalThis.fetch = real;
    }
    const [call] = raw as Array<{
      url: string;
      headers: Record<string, string>;
      body: Record<string, unknown> & { messages: Array<Record<string, string>> };
    }>;
    expect(call!.url).toContain('/services/messages?countryCod=ve&messageFormat=json');
    expect(call!.headers['x-api-key']).toBe(API_KEY);
    expect(call!.body).toMatchObject({
      type: 'notifyBatch',
      serviceSID: 'SID1',
      requestDeliveryStatus: true,
      allowConcat: true,
    });
    expect(call!.body.sendDate).toBeUndefined();
    expect(call!.body.messages[0]).toEqual({
      recipient: '584121000000',
      message: 'Hola',
      messageId: expect.stringMatching(/^S\d+-R\d+$/),
    });
  });

  it('lo reservado no se cuenta como consumido hasta que el envío sale', async () => {
    await confirmed(10, { scheduledAt: '2026-12-03T09:00' });
    const b = await balance();
    expect(Number(b.reservedBs)).toBeGreaterThan(0);
    expect(b.consumedBs).toBe('0.0000');
  });

  it('dos pasadas del planificador al mismo tiempo despachan el envío una sola vez', async () => {
    await confirmed(5);
    const [a, b] = await Promise.all([runSchedulerTick(h.ctx), runSchedulerTick(h.ctx)]);
    expect(a + b).toBe(1);
    expect(sim.received).toHaveLength(1);
  });

  it('sin respuesta reintenta 3 veces, devuelve el costo y avisa a soporte (RF-30)', async () => {
    const before = await balance();
    const id = await confirmed(6);
    sim.behavior.mode = 'drop';
    await runSchedulerTick(h.ctx);
    expect(sim.behavior.hits).toBe(3);
    const s = await shipmentOf(id);
    expect(s.status).toBe('failed');
    expect(s.errorMessage).toMatch(/Error de despacho/);
    expect(await byStatus(id)).toEqual({ error: 6 });
    expect((await balance()).availableBs).toBe(before.availableBs);
    expect(h.mails.some((m) => /Error de despacho/.test(m.subject))).toBe(true);
    const refunds = await h.ctx.db
      .select()
      .from(ledgerEntries)
      .where(eq(ledgerEntries.type, 'refund'));
    expect(refunds.length).toBeGreaterThan(0);
  });

  it('un error de la API no se reintenta, pero igual devuelve el costo y alerta (RF-30a)', async () => {
    const before = await balance();
    const id = await confirmed(4);
    sim.behavior.mode = 'api_error';
    await runSchedulerTick(h.ctx);
    expect(sim.behavior.hits).toBe(1);
    expect((await shipmentOf(id)).status).toBe('failed');
    expect((await balance()).availableBs).toBe(before.availableBs);
    expect(h.mails.some((m) => /Error de despacho/.test(m.subject))).toBe(true);
  });

  it('un error HTTP con cuerpo largo no deja el envío colgado y el cliente no ve la respuesta (QA-002)', async () => {
    const before = await balance();
    const id = await confirmed(2);
    const body = `<p>${'Error interno del servidor IP 203.0.113.9 '.repeat(40)}</p>`;
    const fake = createServer((_req, res) => {
      res.statusCode = 500;
      res.end(body);
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
    const original = h.ctx.config.DINAMA_API_URL;
    h.ctx.config.DINAMA_API_URL = `http://127.0.0.1:${(fake.address() as { port: number }).port}`;
    try {
      await runSchedulerTick(h.ctx);
    } finally {
      h.ctx.config.DINAMA_API_URL = original;
      fake.close();
    }
    const s = await shipmentOf(id);
    expect(s.status).toBe('failed');
    expect(s.errorMessage).toContain('Dinama respondió 500');
    expect(s.errorMessage).not.toContain('203.0.113.9');
    expect(await byStatus(id)).toEqual({ error: 2 });
    expect((await balance()).availableBs).toBe(before.availableBs);
    const mail = h.mails.find((m) => /Error de despacho/.test(m.subject));
    expect(mail?.text).toContain('203.0.113.9');
  });

  it('un número que entra a la lista negra antes de salir no se envía y se le devuelve su costo (T52)', async () => {
    const before = await balance();
    const id = await confirmed(5);
    const fullCost = Number(before.availableBs) - Number((await balance()).availableBs);
    await h.ctx.db.insert(optoutNumbers).values([
      { companyId, phone: '584121000001', source: 'manual' },
      { companyId, phone: '584121000003', source: 'dinama_sync' },
    ]);
    await runSchedulerTick(h.ctx);
    expect(sim.received.flatMap((r) => r.recipients).sort()).toEqual([
      '584121000000',
      '584121000002',
      '584121000004',
    ]);
    expect(await byStatus(id)).toEqual({ sent: 3, error: 2 });
    const blocked = await h.ctx.db.select().from(messages).where(eq(messages.shipmentId, id));
    expect(blocked.filter((m) => m.detail === 'En lista negra al despachar')).toHaveLength(2);
    const s = await shipmentOf(id);
    expect(s.status).toBe('sent');
    expect(s.errorMessage).toMatch(/2 mensajes no salieron/);
    // Solo se cobran los 3 que salieron, de los 5 que se habían debitado al confirmar.
    const after = await balance();
    expect(Number(before.availableBs) - Number(after.availableBs)).toBeCloseTo(
      (fullCost * 3) / 5,
      3,
    );
  });

  it('una empresa sin API key no despacha y recupera su saldo', async () => {
    const before = await balance();
    const id = await confirmed(3);
    await h.ctx.db.update(companies).set({ apiKeyEnc: '' }).where(eq(companies.id, companyId));
    await runSchedulerTick(h.ctx);
    expect(sim.behavior.hits).toBe(0);
    expect((await shipmentOf(id)).status).toBe('failed');
    expect((await balance()).availableBs).toBe(before.availableBs);
  });

  it('un envío en proceso ya no se puede cancelar', async () => {
    const id = await confirmed(3);
    await runSchedulerTick(h.ctx);
    const res = await h.request(cli, 'POST', `/api/shipments/${id}/cancel`);
    expect(res.statusCode).toBe(409);
  });

  describe('avisos de entrega (T53)', () => {
    async function sentShipment() {
      const id = await confirmed(3);
      await runSchedulerTick(h.ctx);
      const [company] = await h.ctx.db.select().from(companies).where(eq(companies.id, companyId));
      const msgs = await h.ctx.db.select().from(messages).where(eq(messages.shipmentId, id));
      return { id, token: company!.webhookToken, ids: msgs.map((m) => m.messageId) };
    }
    const dlr = (token: string, body: unknown) =>
      h.request(null, 'POST', `/webhooks/dinama/${token}`, body);

    it('statusCode 10 confirma y 100 u otro marca Error', async () => {
      const { id, token, ids } = await sentShipment();
      const first = await dlr(token, {
        type: 'receipt',
        serviceSID: 'SID1',
        recipient: '584121000000',
        messageId: ids[0],
        statusCode: 10,
        statusDescription: 'Mensaje recibido',
      });
      // Dinama espera como respuesta un ack con errorCode 0.
      expect(first.json()).toEqual({ type: 'ack', errorCode: 0, errorDescription: 'OK' });
      await dlr(token, { messageId: ids[1], statusCode: 100, serviceSID: 'SID1' });
      await dlr(token, { messageId: ids[2], statusCode: 37 });
      expect(await byStatus(id)).toEqual({ confirmed: 1, error: 2 });
    });

    it('el detalle y la lista muestran cuántos mensajes salieron, se entregaron o fallaron', async () => {
      const { id, token, ids } = await sentShipment();
      await dlr(token, { messageId: ids[0], statusCode: 10 });
      await dlr(token, { messageId: ids[1], statusCode: 100 });
      const detail = (await h.request(cli, 'GET', `/api/shipments/${id}`)).json();
      expect(detail.delivery).toEqual({ queued: 0, sent: 1, confirmed: 1, error: 1 });
      const list = (await h.request(cli, 'GET', '/api/shipments')).json();
      expect(list[0].delivery).toEqual({ queued: 0, sent: 1, confirmed: 1, error: 1 });
    });

    it('un aviso repetido o tardío no cambia un estado final', async () => {
      const { id, token, ids } = await sentShipment();
      await dlr(token, { messageId: ids[0], statusCode: 10 });
      const again = await dlr(token, { messageId: ids[0], statusCode: 100 });
      expect(again.statusCode).toBe(200);
      expect(await byStatus(id)).toEqual({ confirmed: 1, sent: 2 });
    });

    it('rechaza token desconocido, aviso inválido y serviceSID de otra empresa', async () => {
      const { token, ids } = await sentShipment();
      expect((await dlr('token-falso', { messageId: ids[0], statusCode: 10 })).statusCode).toBe(
        404,
      );
      expect((await dlr(token, { statusCode: 10 })).statusCode).toBe(400);
      const wrong = await dlr(token, { messageId: ids[0], statusCode: 10, serviceSID: 'OTRO' });
      expect(wrong.statusCode).toBe(400);
      expect(wrong.json().error.code).toBe('service_sid_mismatch');
    });

    it('un aviso de otra empresa no toca mensajes ajenos', async () => {
      const { id, ids } = await sentShipment();
      const other = (
        await h.request(admin, 'POST', '/api/admin/companies', {
          rif: 'J-99999999-9',
          name: 'Empresa Dos',
          serviceSid: 'SID2',
          apiKey: 'otra-clave',
          keyword: 'DOS',
        })
      ).json();
      const [row] = await h.ctx.db.select().from(companies).where(eq(companies.id, other.id));
      const res = await dlr(row!.webhookToken, { messageId: ids[0], statusCode: 10 });
      expect(res.statusCode).toBe(200);
      expect(await byStatus(id)).toEqual({ sent: 3 });
    });
  });
});
