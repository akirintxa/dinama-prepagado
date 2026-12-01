import { users } from '@dinama/db';
import { eq } from 'drizzle-orm';
import { createContext } from '../bootstrap.js';
import { hashPassword, passwordProblem } from '../password.js';

// Uso: pnpm --filter @dinama/api admin:create correo@dominio.com "Nombre Apellido" "ClaveSegura123"
const [email, name, password] = process.argv.slice(2);
if (!email || !name || !password) {
  console.error('Uso: admin:create <correo> <nombre> <clave>');
  process.exit(1);
}
const problem = passwordProblem(password);
if (problem) {
  console.error(problem);
  process.exit(1);
}

const { ctx, close } = createContext();
try {
  const lower = email.trim().toLowerCase();
  const [existing] = await ctx.db.select().from(users).where(eq(users.email, lower));
  if (existing) {
    console.error('Ya existe un usuario con ese correo.');
    process.exit(1);
  }
  await ctx.db.insert(users).values({
    email: lower,
    name,
    role: 'dinama_admin',
    companyId: null,
    passwordHash: await hashPassword(password),
  });
  console.log(`Admin Dinama creado: ${lower}`);
} finally {
  await close();
}
