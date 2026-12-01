import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  decimal,
  index,
  int,
  json,
  mysqlEnum,
  mysqlTable,
  timestamp,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/mysql-core';

// Nota (MySQL + Drizzle): no combinar `timestamp` con precisión fraccionaria y `defaultNow`; se usan segundos.
// Dinero: DECIMAL(20,4) para Bs y DECIMAL(20,8) para precios unitarios. Los valores salen como string.

const id = () => bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey();
const fk = (name: string) => bigint(name, { mode: 'number', unsigned: true });
const createdAt = () => timestamp('created_at').notNull().defaultNow();

/** Metadatos de la aplicación (versión del esquema, banderas internas). */
export const appMeta = mysqlTable('app_meta', {
  key: varchar('key', { length: 64 }).primaryKey(),
  value: varchar('value', { length: 255 }).notNull(),
  updatedAt: timestamp('updated_at').notNull().defaultNow().onUpdateNow(),
});

export const companies = mysqlTable(
  'companies',
  {
    id: id(),
    rif: varchar('rif', { length: 20 }).notNull(),
    name: varchar('name', { length: 200 }).notNull(),
    contact: varchar('contact', { length: 200 }).notNull().default(''),
    serviceSid: varchar('service_sid', { length: 64 }).notNull(),
    /** API key de Dinama, cifrada con AES-256-GCM. Nunca se devuelve por la API. */
    apiKeyEnc: varchar('api_key_enc', { length: 1024 }).notNull().default(''),
    keyword: varchar('keyword', { length: 64 }).notNull().default(''),
    active: boolean('active').notNull().default(true),
    overdraftLimitBs: decimal('overdraft_limit_bs', { precision: 20, scale: 4 })
      .notNull()
      .default('0'),
    maxUsers: int('max_users').notNull().default(2),
    webhookToken: varchar('webhook_token', { length: 64 }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('companies_rif_uq').on(t.rif),
    uniqueIndex('companies_webhook_token_uq').on(t.webhookToken),
    check('companies_max_users_chk', sql`${t.maxUsers} BETWEEN 1 AND 3`),
  ],
);

export const users = mysqlTable(
  'users',
  {
    id: id(),
    /** null = usuario del admin Dinama. */
    companyId: fk('company_id').references(() => companies.id),
    email: varchar('email', { length: 190 }).notNull(),
    name: varchar('name', { length: 200 }).notNull(),
    role: mysqlEnum('role', ['dinama_admin', 'company_admin', 'company_user']).notNull(),
    /** null hasta que el usuario establece su clave con el enlace del correo. */
    passwordHash: varchar('password_hash', { length: 255 }),
    totpSecretEnc: varchar('totp_secret_enc', { length: 255 }),
    failedAttempts: int('failed_attempts').notNull().default(0),
    /** Tras 3 fallos queda bloqueada hasta recuperar la clave (RF-2). */
    locked: boolean('locked').notNull().default(false),
    active: boolean('active').notNull().default(true),
    lastLoginAt: timestamp('last_login_at'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('users_email_uq').on(t.email), index('users_company_idx').on(t.companyId)],
);

export const passwordTokens = mysqlTable(
  'password_tokens',
  {
    id: id(),
    userId: fk('user_id')
      .notNull()
      .references(() => users.id),
    tokenHash: varchar('token_hash', { length: 64 }).notNull(),
    purpose: mysqlEnum('purpose', ['reset', 'invite']).notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    usedAt: timestamp('used_at'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('password_tokens_hash_uq').on(t.tokenHash)],
);

/** Productos de monto fijo. Borrar = `deletedAt`: solo se retira de las recargas nuevas (RF-7). */
export const products = mysqlTable('products', {
  id: id(),
  name: varchar('name', { length: 120 }).notNull(),
  volume: int('volume').notNull(),
  priceUsd: decimal('price_usd', { precision: 20, scale: 4 }).notNull(),
  deletedAt: timestamp('deleted_at'),
  createdAt: createdAt(),
});

/** Tarifas de operadora en Bs por SMS, con vigencia (RF-8, 8a). El historial no se borra. */
export const operatorRates = mysqlTable(
  'operator_rates',
  {
    id: id(),
    operator: mysqlEnum('operator', ['digitel', 'movistar', 'movilnet']).notNull(),
    rateBs: decimal('rate_bs', { precision: 20, scale: 8 }).notNull(),
    validFrom: date('valid_from', { mode: 'string' }).notNull(),
    createdBy: fk('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('operator_rates_uq').on(t.operator, t.validFrom)],
);

/** Tasas BCV por fecha (RF-10a). La fuente queda registrada: automática o manual con motivo. */
export const bcvRates = mysqlTable(
  'bcv_rates',
  {
    id: id(),
    rateDate: date('rate_date', { mode: 'string' }).notNull(),
    rate: decimal('rate', { precision: 20, scale: 4 }).notNull(),
    source: mysqlEnum('source', ['auto', 'manual']).notNull(),
    reason: varchar('reason', { length: 255 }),
    createdBy: fk('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('bcv_rates_date_uq').on(t.rateDate)],
);

/** Saldo que nace de una recarga, con su precio unitario propio (RF-10). */
export const lots = mysqlTable(
  'lots',
  {
    id: id(),
    companyId: fk('company_id')
      .notNull()
      .references(() => companies.id),
    productId: fk('product_id')
      .notNull()
      .references(() => products.id),
    productName: varchar('product_name', { length: 120 }).notNull(),
    volume: int('volume').notNull(),
    priceUsd: decimal('price_usd', { precision: 20, scale: 4 }).notNull(),
    paymentDate: date('payment_date', { mode: 'string' }).notNull(),
    paymentRef: varchar('payment_ref', { length: 120 }).notNull(),
    bcvRate: decimal('bcv_rate', { precision: 20, scale: 4 }).notNull(),
    bcvRateDate: date('bcv_rate_date', { mode: 'string' }).notNull(),
    amountBs: decimal('amount_bs', { precision: 20, scale: 4 }).notNull(),
    unitPriceBs: decimal('unit_price_bs', { precision: 20, scale: 8 }).notNull(),
    expiresAt: timestamp('expires_at'),
    createdBy: fk('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index('lots_company_idx').on(t.companyId, t.createdAt)],
);

/** Libro de saldo: solo inserción (triggers y migración 0002). El saldo es la suma de los asientos (RF-11). */
export const ledgerEntries = mysqlTable(
  'ledger_entries',
  {
    id: id(),
    companyId: fk('company_id')
      .notNull()
      .references(() => companies.id),
    lotId: fk('lot_id').references(() => lots.id),
    type: mysqlEnum('type', ['recharge', 'debit', 'refund', 'adjustment', 'correction']).notNull(),
    amountBs: decimal('amount_bs', { precision: 20, scale: 4 }).notNull(),
    shipmentId: fk('shipment_id'),
    userId: fk('user_id').references(() => users.id),
    reason: varchar('reason', { length: 255 }).notNull().default(''),
    createdAt: createdAt(),
  },
  (t) => [
    index('ledger_company_idx').on(t.companyId, t.createdAt),
    index('ledger_lot_idx').on(t.lotId),
  ],
);

/** Saldo restante por lote, actualizado en la misma transacción que cada asiento. */
export const lotBalances = mysqlTable('lot_balances', {
  lotId: fk('lot_id')
    .primaryKey()
    .references(() => lots.id),
  companyId: fk('company_id')
    .notNull()
    .references(() => companies.id),
  balanceBs: decimal('balance_bs', { precision: 20, scale: 4 }).notNull(),
  updatedAt: timestamp('updated_at').notNull().defaultNow().onUpdateNow(),
});

export const auditLog = mysqlTable(
  'audit_log',
  {
    id: id(),
    userId: fk('user_id'),
    action: varchar('action', { length: 64 }).notNull(),
    entity: varchar('entity', { length: 64 }).notNull().default(''),
    entityId: varchar('entity_id', { length: 64 }),
    ip: varchar('ip', { length: 64 }).notNull().default(''),
    data: json('data'),
    createdAt: createdAt(),
  },
  (t) => [index('audit_created_idx').on(t.createdAt), index('audit_action_idx').on(t.action)],
);
