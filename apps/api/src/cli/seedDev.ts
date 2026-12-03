import { companies, products, users, operatorRates } from '@dinama/db';
import { eq } from 'drizzle-orm';
import { createContext } from '../bootstrap.js';
import { decryptSecret, encryptSecret } from '../crypto.js';
import { hashPassword } from '../password.js';
import { today } from '../services/bcv.js';

// Datos de DEMOSTRACIÓN para el ambiente local. No usar en producción.
// Claves de las cuentas de ejemplo: ver README ("Cuentas de demostración").
const DEMO_PASSWORD = 'Demo-Dinama-2026';
// Token fijo (solo demostración) para que el simulador de Dinama sepa a qué URL mandar los avisos de entrega.
const DEMO_WEBHOOK_TOKEN = 'demo-webhook-token-0001';

const { ctx, close } = createContext();
try {
  const day = today(ctx);

  async function upsertUser(
    email: string,
    name: string,
    role: 'dinama_admin' | 'company_admin' | 'company_user',
    companyId: number | null,
  ) {
    const [u] = await ctx.db.select().from(users).where(eq(users.email, email));
    if (u) return u.id;
    const [res] = await ctx.db
      .insert(users)
      .values({ email, name, role, companyId, passwordHash: await hashPassword(DEMO_PASSWORD) });
    return res.insertId;
  }

  const adminId = await upsertUser(
    'admin@dinama.demo',
    'Admin Dinama (demo)',
    'dinama_admin',
    null,
  );

  let [company] = await ctx.db.select().from(companies).where(eq(companies.rif, 'J-00000000-0'));
  if (!company) {
    const [res] = await ctx.db.insert(companies).values({
      rif: 'J-00000000-0',
      name: 'Empresa Demo C.A.',
      contact: 'contacto@empresa.demo',
      serviceSid: 'SID-DEMO-001',
      apiKeyEnc: encryptSecret('api-key-de-demostracion', ctx.config.SECRET_ENCRYPTION_KEY),
      keyword: 'DEMO',
      maxUsers: 3,
      webhookToken: DEMO_WEBHOOK_TOKEN,
    });
    [company] = await ctx.db.select().from(companies).where(eq(companies.id, res.insertId));
  } else {
    // El token del webhook de demostración es fijo. La API key y el SID NO se pisan: la persona puede haber
    // cargado los reales de Dinama. Solo se restablecen con SEED_RESET_COMPANY=1, o si la API key guardada ya
    // no se puede descifrar (la llave de cifrado cambió).
    const set: Partial<typeof companies.$inferInsert> = { webhookToken: DEMO_WEBHOOK_TOKEN };
    let unreadable = false;
    try {
      decryptSecret(company.apiKeyEnc ?? '', ctx.config.SECRET_ENCRYPTION_KEY);
    } catch {
      unreadable = true;
    }
    if (process.env.SEED_RESET_COMPANY === '1' || unreadable) {
      set.apiKeyEnc = encryptSecret('api-key-de-demostracion', ctx.config.SECRET_ENCRYPTION_KEY);
      set.serviceSid = 'SID-DEMO-001';
      console.log(
        unreadable
          ? 'Empresa Demo: la API key guardada no se pudo leer; se restableció la de demostración.'
          : 'Empresa Demo: API key y SID restablecidos (SEED_RESET_COMPANY=1).',
      );
    }
    await ctx.db.update(companies).set(set).where(eq(companies.id, company.id));
  }
  await upsertUser('cliente.admin@empresa.demo', 'Ana Admin (demo)', 'company_admin', company!.id);
  await upsertUser(
    'cliente.usuario@empresa.demo',
    'Luis Usuario (demo)',
    'company_user',
    company!.id,
  );

  const existingProducts = await ctx.db.select().from(products);
  if (existingProducts.length === 0) {
    await ctx.db.insert(products).values(
      [
        [15000, '458'],
        [25000, '750'],
        [50000, '1450'],
        [100000, '2800'],
        [200000, '5400'],
      ].map(([volume, priceUsd]) => ({
        name: `Bolsa ${Number(volume).toLocaleString('es-VE')} SMS`,
        volume: Number(volume),
        priceUsd: String(priceUsd),
      })),
    );
  }

  const rates = await ctx.db.select().from(operatorRates);
  if (rates.length === 0) {
    // Tarifas de ejemplo en Bs/SMS (no son las reales de las operadoras).
    await ctx.db.insert(operatorRates).values([
      { operator: 'digitel', rateBs: '1.2', validFrom: day, createdBy: adminId },
      { operator: 'movistar', rateBs: '1.2', validFrom: day, createdBy: adminId },
      { operator: 'movilnet', rateBs: '1.2', validFrom: day, createdBy: adminId },
    ]);
  }

  console.log('Datos de demostración listos.');
  console.log(`  Admin Dinama:   admin@dinama.demo / ${DEMO_PASSWORD}`);
  console.log(`  Admin empresa:  cliente.admin@empresa.demo / ${DEMO_PASSWORD}`);
  console.log(`  Usuario:        cliente.usuario@empresa.demo / ${DEMO_PASSWORD}`);
} finally {
  await close();
}
