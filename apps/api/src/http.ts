import type { FastifyRequest } from 'fastify';
import { ZodError, type ZodType } from 'zod';
import { forbidden, unauthorized } from './errors.js';
import type { Role } from './services/users.js';

export interface AuthUser {
  id: number;
  email: string;
  name: string;
  role: Role;
  companyId: number | null;
}

declare module 'fastify' {
  interface FastifyRequest {
    user: AuthUser | null;
  }
}

export function parse<T>(schema: ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success) throw result.error;
  return result.data;
}

/** Nombres de campo en español para los errores de validación (QA-004); un campo sin etiqueta muestra su nombre. */
const FIELD_LABELS: Record<string, string> = {
  rif: 'RIF',
  name: 'Nombre',
  contact: 'Contacto',
  serviceSid: 'serviceSID',
  keyword: 'Palabra clave',
  active: 'Activa',
  maxUsers: 'Máximo de usuarios',
  overdraftLimitBs: 'Límite de sobregiro (Bs)',
  apiKey: 'API key',
  email: 'Correo',
  role: 'Rol',
  password: 'Contraseña',
  currentPassword: 'Contraseña actual',
  newPassword: 'Contraseña nueva',
  companyId: 'Empresa',
  productId: 'Bolsa',
  reference: 'Referencia',
  volume: 'Volumen',
  priceUsd: 'Precio (USD)',
  rateBs: 'Tarifa (Bs)',
  rate: 'Tasa',
  validFrom: 'Vigente desde',
  operator: 'Operadora',
  scheduledAt: 'Fecha y hora de salida',
  phrase: 'Frase',
};

export function describeZodError(err: ZodError): string {
  return err.issues
    .map((i) => {
      const last = i.path.at(-1);
      const field = typeof last === 'string' ? (FIELD_LABELS[last] ?? last) : undefined;
      return `${field ?? 'cuerpo'}: ${i.message}`;
    })
    .join('; ');
}

export function requireUser(req: FastifyRequest): AuthUser {
  if (!req.user) throw unauthorized('Debe iniciar sesión');
  return req.user;
}

export function requireRole(req: FastifyRequest, ...roles: Role[]): AuthUser {
  const user = requireUser(req);
  if (!roles.includes(user.role)) throw forbidden();
  return user;
}

/** Empresa del usuario autenticado: toda consulta de cliente se filtra por ella (aislamiento multi-empresa). */
export function requireCompanyId(req: FastifyRequest): number {
  const user = requireRole(req, 'company_admin', 'company_user');
  if (user.companyId === null) throw forbidden();
  return user.companyId;
}

export const actorOf = (req: FastifyRequest) => ({ id: requireUser(req).id, ip: req.ip });
