import { migrate } from 'drizzle-orm/mysql2/migrator';
import { fileURLToPath } from 'node:url';
import { createDb, createPool } from './client.js';

const migrationsFolder = fileURLToPath(new URL('../migrations', import.meta.url));

/** La migración 0006 crea un índice único en lots.payment_ref: si ya hay referencias repetidas, falla sin decir cuáles. */
async function checkDuplicateRefs(pool: ReturnType<typeof createPool>) {
  const [tables] = await pool.query(
    "SELECT 1 FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'lots'",
  );
  if ((tables as unknown[]).length === 0) return;
  const [idx] = await pool.query(
    "SELECT 1 FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'lots' AND index_name = 'lots_payment_ref_uq'",
  );
  if ((idx as unknown[]).length > 0) return;
  const [dups] = await pool.query(
    'SELECT payment_ref, COUNT(*) AS n, GROUP_CONCAT(id) AS lot_ids FROM lots GROUP BY payment_ref HAVING COUNT(*) > 1',
  );
  const rows = dups as { payment_ref: string; n: number; lot_ids: string }[];
  if (rows.length === 0) return;
  console.error(
    'No se puede aplicar la migración: hay referencias de recarga repetidas (cada referencia debe ser única).',
  );
  for (const r of rows)
    console.error(`  referencia "${r.payment_ref}": ${r.n} recargas (ids de lote: ${r.lot_ids})`);
  console.error(
    'Corrija las referencias (UPDATE lots SET payment_ref = ... WHERE id = ...) y reintente.',
  );
  process.exit(1);
}

async function main() {
  const pool = createPool();
  try {
    await checkDuplicateRefs(pool);
    await migrate(createDb(pool), { migrationsFolder });
    console.log('Migraciones aplicadas.');
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  const cause = err instanceof Error && err.cause instanceof Error ? ` (${err.cause.message})` : '';
  console.error('Error aplicando migraciones:', err instanceof Error ? err.message : err, cause);
  process.exit(1);
});
