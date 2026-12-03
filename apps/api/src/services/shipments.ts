import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  caracasDate,
  dec,
  parseShipmentFile,
  TemplateError,
  validateShipment,
  type MessageRow,
} from '@dinama/core';
import {
  companies,
  forbiddenPhrases,
  ledgerEntries,
  messages,
  optoutNumbers,
  rejectedUploads,
  shipments,
  uploadRows,
  users,
} from '@dinama/db';
import { and, asc, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import type { AppContext } from '../context.js';
import { badRequest, conflict, forbidden, notFound } from '../errors.js';
import { audit } from './audit.js';
import { loadDebitLots, planForSegments } from './shipmentBilling.js';

type ShipmentRow = typeof shipments.$inferSelect;

const INSERT_CHUNK = 1000;
const INVALID_SAMPLE = 100;

export interface ShipmentSummary {
  templateType: string;
  totalRows: number;
  valid: number;
  invalid: number;
  duplicates: number;
  blacklisted: number;
  totalSegments: number;
  /** Segmentos de los duplicados excluidos, por si el usuario decide incluirlos (RF-21). */
  duplicateSegments: number;
  requiresSegmentAcceptance: boolean;
  costBs: string | null;
  availableBs: string;
  balanceAfterBs: string | null;
  sufficient: boolean;
  shortfallBs: string | null;
  shortfallSegments: number;
  /** Costo y saldo si se incluyen también los duplicados; null si no hay duplicados (QA-003). */
  withDuplicates: {
    costBs: string | null;
    balanceAfterBs: string | null;
    sufficient: boolean;
    shortfallBs: string | null;
    shortfallSegments: number;
  } | null;
  invalidSample: Array<{ rowNumber: number; reason: string }>;
  preview: Array<{
    rowNumber: number;
    phone: string;
    operator: string;
    text: string;
    segments: number;
    encoding: string;
  }>;
}

export function publicShipment(s: ShipmentRow, responsible?: string) {
  const { filePath, ...rest } = s;
  void filePath;
  return { ...rest, ...(responsible !== undefined ? { responsible } : {}) };
}

const fmt = (v: ReturnType<typeof dec>) => v.toFixed(4);

/** Crea el envío en estado "validando", guarda el archivo y lanza la validación sin bloquear (RF-16, 24). */
export async function createShipment(
  ctx: AppContext,
  input: {
    companyId: number;
    userId: number;
    fileName: string;
    buffer: Buffer;
    externalRef?: string;
    category?: string;
    ip?: string;
  },
): Promise<ShipmentRow> {
  if (!/\.xlsx$/i.test(input.fileName))
    throw badRequest('Solo se aceptan archivos Excel (.xlsx) con la plantilla de Dinama');
  if (input.buffer.length === 0) throw badRequest('El archivo está vacío');

  const [company] = await ctx.db.select().from(companies).where(eq(companies.id, input.companyId));
  if (!company) throw notFound('Empresa no encontrada');
  if (!company.active)
    throw forbidden('La empresa está inactiva y no puede cargar envíos nuevos', 'company_inactive');

  const stamp = caracasDate(ctx.now()).replaceAll('-', '');
  const ref = (input.externalRef ?? '').trim() || `ENV-${stamp}-${randomBytes(3).toString('hex')}`;
  const [dup] = await ctx.db
    .select({ id: shipments.id })
    .from(shipments)
    .where(and(eq(shipments.companyId, input.companyId), eq(shipments.externalRef, ref)));
  if (dup) throw conflict('Ya existe un envío con ese identificador', 'external_ref_taken');

  // El nombre en disco no usa el nombre del usuario (evita rutas maliciosas).
  const dir = path.resolve(ctx.config.UPLOAD_DIR);
  await mkdir(dir, { recursive: true });
  const filePath = path.join(
    dir,
    `${input.companyId}-${Date.now()}-${randomBytes(6).toString('hex')}.xlsx`,
  );
  await writeFile(filePath, input.buffer);

  const [res] = await ctx.db.insert(shipments).values({
    companyId: input.companyId,
    externalRef: ref,
    category: (input.category ?? '').trim().slice(0, 80),
    fileName: input.fileName.slice(0, 255),
    filePath,
    status: 'validating',
    createdBy: input.userId,
  });
  const id = res.insertId;
  await audit(ctx, {
    userId: input.userId,
    ip: input.ip,
    action: 'shipment.upload',
    entity: 'shipment',
    entityId: id,
    data: { fileName: input.fileName, externalRef: ref },
  });
  // La API no espera a la validación: responde enseguida y la consulta de estado la sigue.
  void runValidation(ctx, id).catch((err) =>
    ctx.logError?.(err, `Falló la validación del envío ${id}`),
  );
  const [row] = await ctx.db.select().from(shipments).where(eq(shipments.id, id));
  return row!;
}

async function fail(ctx: AppContext, id: number, message: string) {
  await ctx.db
    .update(shipments)
    .set({ status: 'failed', errorMessage: message.slice(0, 500) })
    .where(eq(shipments.id, id));
}

/** Job de validación (T42, T83): lee el Excel, valida y deja el resumen o el rechazo. */
export async function runValidation(ctx: AppContext, shipmentId: number): Promise<void> {
  const [shipment] = await ctx.db.select().from(shipments).where(eq(shipments.id, shipmentId));
  if (!shipment || shipment.status !== 'validating') return;

  let parsed;
  try {
    parsed = await parseShipmentFile(await readFile(shipment.filePath));
  } catch (err) {
    if (err instanceof TemplateError) return fail(ctx, shipmentId, err.message);
    ctx.logError?.(err, `No se pudo leer el archivo del envío ${shipmentId}`);
    return fail(
      ctx,
      shipmentId,
      'No se pudo leer el archivo. Verifique que sea la plantilla de Dinama.',
    );
  }

  try {
    const phrases = await ctx.db
      .select({ phrase: forbiddenPhrases.phrase })
      .from(forbiddenPhrases)
      .where(eq(forbiddenPhrases.active, true));
    const blocked = await ctx.db
      .select({ phone: optoutNumbers.phone })
      .from(optoutNumbers)
      .where(and(eq(optoutNumbers.companyId, shipment.companyId), isNull(optoutNumbers.removedAt)));
    const result = validateShipment(parsed, {
      forbiddenPhrases: phrases.map((p) => p.phrase),
      blacklist: new Set(blocked.map((b) => b.phone)),
    });

    if (result.status === 'rejected') {
      await rejectForForbiddenContent(ctx, shipment, result.hits);
      return;
    }

    await ctx.db.delete(uploadRows).where(eq(uploadRows.shipmentId, shipmentId));
    const toRow = (m: MessageRow, state: 'valid' | 'duplicate' | 'blacklisted') => ({
      shipmentId,
      rowNumber: m.rowNumber,
      state,
      phone: m.phone,
      operator: m.operator,
      text: m.text,
      encoding: m.encoding,
      segments: m.segments,
    });
    const all = [
      ...result.valid.map((m) => toRow(m, 'valid')),
      ...result.duplicates.map((m) => toRow(m, 'duplicate')),
      ...result.blacklisted.map((m) => toRow(m, 'blacklisted')),
      ...result.invalid.map((r) => ({
        shipmentId,
        rowNumber: r.rowNumber,
        state: 'invalid' as const,
        reason: r.reason,
      })),
    ];
    for (let i = 0; i < all.length; i += INSERT_CHUNK)
      await ctx.db.insert(uploadRows).values(all.slice(i, i + INSERT_CHUNK));

    const summary = await buildSummary(ctx, shipment.companyId, parsed.type, result);
    await ctx.db
      .update(shipments)
      .set({ status: 'ready', summary, errorMessage: null })
      .where(eq(shipments.id, shipmentId));
  } catch (err) {
    ctx.logError?.(err, `Falló la validación del envío ${shipmentId}`);
    await fail(ctx, shipmentId, 'No se pudo validar el archivo. Intente de nuevo.');
  }
}

/** Costo estimado y saldo resultante con el débito FIFO por lotes (RF-22, 25, 26). */
async function buildSummary(
  ctx: AppContext,
  companyId: number,
  templateType: string,
  result: Extract<ReturnType<typeof validateShipment>, { status: 'ok' }>,
): Promise<ShipmentSummary> {
  const lotRows = await loadDebitLots(ctx.db, companyId);
  const [company] = await ctx.db.select().from(companies).where(eq(companies.id, companyId));
  const available = lotRows.reduce((acc, l) => acc.plus(l.balanceBs), dec(0));
  const limit = company?.overdraftLimitBs ?? '0';
  const plan = planForSegments(lotRows, result.totalSegments, limit);
  const duplicateSegments = result.duplicates.reduce((acc, m) => acc + m.segments, 0);
  const planDup =
    result.duplicates.length > 0
      ? planForSegments(lotRows, result.totalSegments + duplicateSegments, limit)
      : null;
  return {
    templateType,
    totalRows: result.totalRows,
    valid: result.totalMessages,
    invalid: result.invalid.length,
    duplicates: result.duplicates.length,
    blacklisted: result.blacklisted.length,
    totalSegments: result.totalSegments,
    duplicateSegments,
    requiresSegmentAcceptance: result.requiresSegmentAcceptance,
    costBs: plan.ok ? fmt(plan.totalBs) : null,
    availableBs: fmt(available),
    balanceAfterBs: plan.ok ? fmt(available.minus(plan.totalBs)) : null,
    sufficient: plan.ok,
    shortfallBs: plan.ok ? null : plan.shortfallBs ? fmt(plan.shortfallBs) : null,
    shortfallSegments: plan.ok ? 0 : plan.shortfallSegments,
    withDuplicates: planDup
      ? {
          costBs: planDup.ok ? fmt(planDup.totalBs) : null,
          balanceAfterBs: planDup.ok ? fmt(available.minus(planDup.totalBs)) : null,
          sufficient: planDup.ok,
          shortfallBs: planDup.ok ? null : planDup.shortfallBs ? fmt(planDup.shortfallBs) : null,
          shortfallSegments: planDup.ok ? 0 : planDup.shortfallSegments,
        }
      : null,
    invalidSample: result.invalid.slice(0, INVALID_SAMPLE),
    preview: result.preview.map((m) => ({
      rowNumber: m.rowNumber,
      phone: m.phone,
      operator: m.operator,
      text: m.text,
      segments: m.segments,
      encoding: m.encoding,
    })),
  };
}

/** Rechazo del archivo completo: no cobra, guarda el rechazo y avisa a soporte (RF-44, 45, 46). */
async function rejectForForbiddenContent(
  ctx: AppContext,
  shipment: ShipmentRow,
  hits: Array<{ rowNumber: number; phrases: string[] }>,
): Promise<void> {
  const [rejected] = await ctx.db.insert(rejectedUploads).values({
    companyId: shipment.companyId,
    userId: shipment.createdBy,
    shipmentId: shipment.id,
    fileName: shipment.fileName,
    rows: hits,
  });
  await ctx.db
    .update(shipments)
    .set({
      status: 'rejected',
      errorMessage: 'El archivo contiene contenido no permitido y no se puede enviar.',
      summary: { hits: hits.slice(0, 200), totalHits: hits.length },
    })
    .where(eq(shipments.id, shipment.id));
  await audit(ctx, {
    userId: shipment.createdBy,
    action: 'shipment.rejected_forbidden',
    entity: 'shipment',
    entityId: shipment.id,
    data: { rejectedUploadId: rejected.insertId, rows: hits.length },
  });

  const [company] = await ctx.db
    .select()
    .from(companies)
    .where(eq(companies.id, shipment.companyId));
  const [user] = await ctx.db.select().from(users).where(eq(users.id, shipment.createdBy));
  const lines = hits
    .slice(0, 50)
    .map((h) => `  Fila ${h.rowNumber}: ${h.phrases.join(', ')}`)
    .join('\n');
  try {
    await ctx.mailer.send({
      to: ctx.config.SUPPORT_EMAIL,
      subject: `Archivo rechazado por contenido prohibido: ${company?.name ?? shipment.companyId}`,
      text:
        `Empresa: ${company?.name ?? ''} (RIF ${company?.rif ?? ''})\n` +
        `Usuario: ${user?.name ?? ''} <${user?.email ?? ''}>\n` +
        `Archivo: ${shipment.fileName}\n` +
        `Filas con frases prohibidas: ${hits.length}\n${lines}\n`,
    });
    await ctx.db
      .update(rejectedUploads)
      .set({ mailSentAt: ctx.now() })
      .where(eq(rejectedUploads.id, rejected.insertId));
  } catch (err) {
    // El rechazo ya quedó registrado; el correo se puede reenviar a mano desde el seguimiento.
    ctx.logError?.(err, 'No se pudo enviar el correo de rechazo a soporte');
  }
}

export interface DeliveryCounts {
  queued: number;
  sent: number;
  confirmed: number;
  error: number;
}

/** Mensajes de cada envío por estado (RF-34): lo que salió, se confirmó o falló. */
export async function deliveryCounts(
  ctx: Pick<AppContext, 'db'>,
  shipmentIds: number[],
): Promise<Map<number, DeliveryCounts>> {
  const out = new Map<number, DeliveryCounts>();
  if (shipmentIds.length === 0) return out;
  const rows = await ctx.db
    .select({
      shipmentId: messages.shipmentId,
      status: messages.status,
      n: sql<number>`COUNT(*)`,
    })
    .from(messages)
    .where(inArray(messages.shipmentId, shipmentIds))
    .groupBy(messages.shipmentId, messages.status);
  for (const r of rows) {
    const c = out.get(r.shipmentId) ?? { queued: 0, sent: 0, confirmed: 0, error: 0 };
    c[r.status] = Number(r.n);
    out.set(r.shipmentId, c);
  }
  return out;
}

export async function getShipment(ctx: AppContext, companyId: number, id: number) {
  const [row] = await ctx.db
    .select()
    .from(shipments)
    .where(and(eq(shipments.id, id), eq(shipments.companyId, companyId)));
  if (!row) throw notFound('Envío no encontrado');
  return row;
}

export async function listShipments(ctx: AppContext, companyId: number) {
  const rows = await ctx.db
    .select({ shipment: shipments, responsible: users.name })
    .from(shipments)
    .innerJoin(users, eq(users.id, shipments.createdBy))
    .where(and(eq(shipments.companyId, companyId), ne(shipments.status, 'discarded')))
    .orderBy(desc(shipments.createdAt), desc(shipments.id))
    .limit(200);
  const delivery = await deliveryCounts(
    ctx,
    rows.map((r) => r.shipment.id),
  );
  // Lo devuelto (cancelación o mensajes con error antes de salir) para mostrar el costo neto.
  const ids = rows.map((r) => r.shipment.id);
  const refunds = new Map<number, string>();
  if (ids.length > 0) {
    const sums = await ctx.db
      .select({
        shipmentId: ledgerEntries.shipmentId,
        total: sql<string>`COALESCE(SUM(${ledgerEntries.amountBs}), 0)`,
      })
      .from(ledgerEntries)
      .where(and(eq(ledgerEntries.type, 'refund'), inArray(ledgerEntries.shipmentId, ids)))
      .groupBy(ledgerEntries.shipmentId);
    for (const r of sums)
      if (r.shipmentId !== null) refunds.set(r.shipmentId, dec(r.total).toFixed(4));
  }
  return rows.map((r) => {
    const s = (r.shipment.summary ?? {}) as Partial<ShipmentSummary>;
    return {
      ...publicShipment(r.shipment, r.responsible),
      summary: undefined,
      counts: { valid: s.valid ?? null, segments: s.totalSegments ?? null },
      delivery: delivery.get(r.shipment.id) ?? null,
      refundedBs: refunds.get(r.shipment.id) ?? '0.0000',
    };
  });
}

export async function listRows(
  ctx: AppContext,
  shipmentId: number,
  state: 'valid' | 'invalid' | 'duplicate' | 'blacklisted',
  limit: number,
  offset: number,
) {
  return ctx.db
    .select({
      rowNumber: uploadRows.rowNumber,
      reason: uploadRows.reason,
      phone: uploadRows.phone,
      operator: uploadRows.operator,
      text: uploadRows.text,
      segments: uploadRows.segments,
    })
    .from(uploadRows)
    .where(and(eq(uploadRows.shipmentId, shipmentId), eq(uploadRows.state, state)))
    .orderBy(asc(uploadRows.rowNumber))
    .limit(limit)
    .offset(offset);
}
