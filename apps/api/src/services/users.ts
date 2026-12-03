import { companies, passwordTokens, users } from '@dinama/db';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { AppContext } from '../context.js';
import { randomToken, sha256 } from '../crypto.js';
import { badRequest, conflict, notFound } from '../errors.js';
import { hashPassword, passwordProblem } from '../password.js';
import { audit } from './audit.js';

export type UserRow = typeof users.$inferSelect;
export type Role = UserRow['role'];

/** Datos públicos de un usuario (nunca el hash ni el secreto TOTP). */
export function publicUser(u: UserRow) {
  return {
    id: u.id,
    companyId: u.companyId,
    email: u.email,
    name: u.name,
    role: u.role,
    active: u.active,
    locked: u.locked,
    pendingPassword: u.passwordHash === null,
    lastLoginAt: u.lastLoginAt,
    createdAt: u.createdAt,
  };
}

const HOUR = 60 * 60 * 1000;

/** Crea el token y envía el correo. Devuelve false si el correo no salió (el token queda; se puede reenviar). */
export async function issueToken(
  ctx: AppContext,
  user: UserRow,
  purpose: 'reset' | 'invite',
): Promise<boolean> {
  const token = randomToken(32);
  const ttl = purpose === 'invite' ? 72 * HOUR : HOUR;
  await ctx.db.insert(passwordTokens).values({
    userId: user.id,
    tokenHash: sha256(token),
    purpose,
    expiresAt: new Date(ctx.now().getTime() + ttl),
  });
  const link = `${ctx.config.APP_BASE_URL}/reset?token=${token}`;
  const intro =
    purpose === 'invite'
      ? `Hola ${user.name}, se creó su acceso al portal prepago de SMS de Dinama. Establezca su contraseña aquí (el enlace sirve una sola vez y vence en 72 horas):`
      : `Hola ${user.name}, recibimos una solicitud para recuperar su acceso. Establezca una contraseña nueva aquí (el enlace sirve una sola vez y vence en 1 hora):`;
  try {
    await ctx.mailer.send({
      to: user.email,
      subject:
        purpose === 'invite' ? 'Acceso al portal prepago de Dinama' : 'Recuperación de acceso',
      text: `${intro}\n\n${link}\n\nSi usted no lo solicitó, ignore este correo.`,
    });
    return true;
  } catch (err) {
    console.error(
      'No se pudo enviar el correo de acceso:',
      err instanceof Error ? err.message : err,
    );
    return false;
  }
}

/** Avisa por correo que la contraseña cambió. Nunca incluye la contraseña; si el correo falla no afecta el cambio. */
export async function notifyPasswordChanged(
  ctx: AppContext,
  userId: number,
  how: 'change' | 'reset',
): Promise<void> {
  const [user] = await ctx.db.select().from(users).where(eq(users.id, userId));
  if (!user) return;
  const when = new Intl.DateTimeFormat('es-VE', {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: 'America/Caracas',
  }).format(ctx.now());
  const via =
    how === 'reset' ? 'mediante el enlace de recuperación' : 'desde la pantalla Mi cuenta';
  try {
    await ctx.mailer.send({
      to: user.email,
      subject: 'Su contraseña del portal Dinama fue cambiada',
      text:
        `Hola ${user.name}, la contraseña de su acceso al portal prepago de SMS de Dinama se cambió el ${when} (hora de Venezuela), ${via}.\n\n` +
        `Si fue usted, no tiene que hacer nada. Si no fue usted, recupere su acceso desde "Olvidé mi contraseña" y escriba a ${ctx.config.SUPPORT_EMAIL}.`,
    });
  } catch (err) {
    ctx.logError?.(err, 'No se pudo enviar el aviso de cambio de contraseña');
  }
}

/** Usuarios activos de la empresa, incluido el admin de empresa (S2). */
export async function activeUserCount(
  ctx: Pick<AppContext, 'db'>,
  companyId: number,
): Promise<number> {
  const [row] = await ctx.db
    .select({ n: sql<number>`COUNT(*)` })
    .from(users)
    .where(and(eq(users.companyId, companyId), eq(users.active, true)));
  return Number(row?.n ?? 0);
}

async function assertSeat(ctx: AppContext, companyId: number): Promise<void> {
  const [company] = await ctx.db.select().from(companies).where(eq(companies.id, companyId));
  if (!company) throw notFound('Empresa no encontrada');
  if ((await activeUserCount(ctx, companyId)) >= company.maxUsers) {
    const hint =
      company.maxUsers >= 3
        ? 'Es el máximo que admite el portal.'
        : 'Solo el admin Dinama puede aumentarlo (hasta 3).';
    throw conflict(
      `La empresa alcanzó su máximo de ${company.maxUsers} ${company.maxUsers === 1 ? 'usuario activo' : 'usuarios activos'}. ${hint}`,
      'max_users_reached',
    );
  }
}

export interface NewUser {
  companyId: number | null;
  email: string;
  name: string;
  role: Role;
}

/** Crea un usuario sin clave y le envía el enlace para establecerla (RF-5, 5a). */
export async function createUser(
  ctx: AppContext,
  input: NewUser,
  actor: { id: number; ip: string },
): Promise<{ user: UserRow; inviteSent: boolean }> {
  const email = input.email.trim().toLowerCase();
  const [dup] = await ctx.db.select({ id: users.id }).from(users).where(eq(users.email, email));
  if (dup) throw conflict('Ya existe un usuario con ese correo', 'email_taken');
  if (input.companyId === null) {
    if (input.role !== 'dinama_admin')
      throw badRequest('Un usuario sin empresa debe ser admin Dinama');
  } else {
    if (input.role === 'dinama_admin')
      throw badRequest('Un admin Dinama no pertenece a una empresa');
    await assertSeat(ctx, input.companyId);
  }
  const [res] = await ctx.db
    .insert(users)
    .values({ companyId: input.companyId, email, name: input.name.trim(), role: input.role });
  const [user] = await ctx.db.select().from(users).where(eq(users.id, res.insertId));
  await audit(ctx, {
    userId: actor.id,
    ip: actor.ip,
    action: 'user.create',
    entity: 'user',
    entityId: user!.id,
    data: { email, role: input.role, companyId: input.companyId },
  });
  const inviteSent = await issueToken(ctx, user!, 'invite');
  return { user: user!, inviteSent };
}

/** Activa o desactiva respetando el máximo de usuarios. */
export async function setUserActive(
  ctx: AppContext,
  user: UserRow,
  active: boolean,
): Promise<void> {
  if (active && !user.active && user.companyId !== null) await assertSeat(ctx, user.companyId);
  await ctx.db.update(users).set({ active }).where(eq(users.id, user.id));
  if (!active) await ctx.sessions.destroyAll(user.id);
}

/** Consume un token de un solo uso y fija la contraseña; también desbloquea la cuenta (RF-2, 4). */
export async function setPasswordWithToken(
  ctx: AppContext,
  token: string,
  password: string,
  ip: string,
): Promise<void> {
  const problem = passwordProblem(password);
  if (problem) throw badRequest(problem, 'weak_password');
  const [row] = await ctx.db
    .select()
    .from(passwordTokens)
    .where(and(eq(passwordTokens.tokenHash, sha256(token)), isNull(passwordTokens.usedAt)));
  if (!row || row.expiresAt.getTime() < ctx.now().getTime()) {
    throw badRequest('El enlace no es válido o ya venció', 'invalid_token');
  }
  const passwordHash = await hashPassword(password);
  await ctx.db.transaction(async (tx) => {
    const res = await tx
      .update(passwordTokens)
      .set({ usedAt: ctx.now() })
      .where(and(eq(passwordTokens.id, row.id), isNull(passwordTokens.usedAt)));
    if (res[0].affectedRows !== 1)
      throw badRequest('El enlace no es válido o ya venció', 'invalid_token');
    await tx
      .update(users)
      .set({ passwordHash, failedAttempts: 0, locked: false })
      .where(eq(users.id, row.userId));
  });
  await ctx.sessions.destroyAll(row.userId);
  await audit(ctx, {
    userId: row.userId,
    ip,
    action: 'auth.password_set',
    entity: 'user',
    entityId: row.userId,
  });
  // La primera contraseña de una invitación no se avisa: la persona acaba de recibir ese correo.
  if (row.purpose === 'reset') await notifyPasswordChanged(ctx, row.userId, 'reset');
}
