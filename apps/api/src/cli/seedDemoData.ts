import { bcvRates, lots, products, companies, users } from '@dinama/db';
import { eq } from 'drizzle-orm';
import { createContext } from '../bootstrap.js';
import { today } from '../services/bcv.js';
import { registerRecharge } from '../services/finance.js';

// Complemento de `seed:dev` para el paquete de demostración del cliente: deja una tasa BCV de ejemplo y
// un saldo inicial, para poder enviar mensajes desde el primer minuto. Es idempotente y no pisa nada.
const { ctx, close } = createContext();
try {
  const [admin] = await ctx.db.select().from(users).where(eq(users.email, 'admin@dinama.demo'));
  const [company] = await ctx.db.select().from(companies).where(eq(companies.rif, 'J-00000000-0'));
  if (!admin || !company) throw new Error('Falta la siembra base: ejecute antes `pnpm seed:dev`.');

  // La tasa de ejemplo va con fecha de AYER: con internet, la tasa real de hoy se consulta sola;
  // sin internet se usa esta (última disponible).
  const [anyRate] = await ctx.db.select({ id: bcvRates.id }).from(bcvRates).limit(1);
  if (!anyRate) {
    const yesterday = new Date(`${today(ctx)}T00:00:00Z`);
    yesterday.setUTCDate(yesterday.getUTCDate() - 1);
    await ctx.db.insert(bcvRates).values({
      rateDate: yesterday.toISOString().slice(0, 10),
      rate: '250.0000',
      source: 'manual',
      reason: 'Tasa de demostración',
      createdBy: admin.id,
    });
  }

  // Saldo inicial: la bolsa más pequeña, solo si la empresa demo nunca ha recargado.
  const [hasLot] = await ctx.db
    .select({ id: lots.id })
    .from(lots)
    .where(eq(lots.companyId, company.id))
    .limit(1);
  if (!hasLot) {
    const [bag] = await ctx.db.select().from(products).orderBy(products.volume).limit(1);
    if (bag) {
      await registerRecharge(
        ctx,
        { companyId: company.id, productId: bag.id, reference: 'DEMO-0001' },
        { id: admin.id, ip: '127.0.0.1' },
      );
      console.log(`Saldo inicial de demostración: ${bag.name}`);
    }
  }
} finally {
  await close();
}
