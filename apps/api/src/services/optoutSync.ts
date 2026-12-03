import { normalizePhone } from '@dinama/core';
import { companies, optoutNumbers } from '@dinama/db';
import { and, eq, inArray, ne } from 'drizzle-orm';
import type { AppContext } from '../context.js';
import { decryptSecret } from '../crypto.js';
import { audit } from './audit.js';
import { fetchOptOuts } from './dinamaClient.js';

/** Dinama acepta rangos de hasta 15 días; se pide uno un poco menor para no rozar el límite. */
const WINDOW_MS = 15 * 24 * 60 * 60 * 1000 - 60_000;
/** Tope de usuarios por llamada de Dinama; si llega completo puede haber más (RF-39). */
const MAX_USERS_PER_CALL = 15_000;

export type OptOutSyncResult =
  | {
      ok: true;
      fetched: number;
      added: number;
      reactivated: number;
      skipped: number;
      truncated: boolean;
    }
  | { ok: false; error: string };

/**
 * Trae las bajas de los últimos 15 días de una empresa y las deja en su lista negra (T54, RF-39, 40).
 * Es idempotente: se pide siempre la misma ventana móvil, así una sincronización fallida se recupera sola
 * mientras no pasen más de 15 días. Un número que el admin quitó a mano solo vuelve a bloquearse si Dinama
 * reporta una baja posterior a ese retiro.
 */
export async function syncCompanyOptOuts(
  ctx: AppContext,
  companyId: number,
  actorUserId: number | null = null,
): Promise<OptOutSyncResult> {
  const [company] = await ctx.db.select().from(companies).where(eq(companies.id, companyId));
  if (!company) return { ok: false, error: 'La empresa no existe' };
  if (company.apiKeyEnc === '')
    return { ok: false, error: 'La empresa no tiene API key de Dinama' };
  let apiKey: string;
  try {
    apiKey = decryptSecret(company.apiKeyEnc, ctx.config.SECRET_ENCRYPTION_KEY);
  } catch (err) {
    ctx.logError?.(err, `No se pudo descifrar la API key de la empresa ${company.id}`);
    return {
      ok: false,
      error: 'No se pudo leer la API key de la empresa; vuelva a cargarla en su ficha',
    };
  }

  const to = ctx.now();
  const from = new Date(to.getTime() - WINDOW_MS);
  const res = await fetchOptOuts(
    {
      baseUrl: ctx.config.DINAMA_API_URL,
      apiKey,
      serviceSid: company.serviceSid,
      timeoutMs: ctx.config.DINAMA_TIMEOUT_MS,
    },
    from,
    to,
  );
  if (res.kind !== 'ok') {
    if (res.kind === 'api_error' && res.diagnostic)
      ctx.logError?.(
        new Error(`${res.detail}: ${res.diagnostic}`),
        `Dinama rechazó getOptOut de la empresa ${company.id}`,
      );
    return { ok: false, error: res.detail };
  }

  const items = new Map<string, Date>();
  let skipped = 0;
  for (const o of res.optOuts) {
    const p = normalizePhone(o.user);
    if (!p.ok) {
      skipped += 1; // número que no es móvil de Venezuela: no aplica a esta plataforma
      continue;
    }
    const prev = items.get(p.phone);
    const at = o.at ?? to;
    if (!prev || at > prev) items.set(p.phone, at);
  }

  let added = 0;
  let reactivated = 0;
  const phones = [...items.keys()];
  for (let i = 0; i < phones.length; i += 500) {
    const chunk = phones.slice(i, i + 500);
    const existing = new Map(
      (
        await ctx.db
          .select()
          .from(optoutNumbers)
          .where(and(eq(optoutNumbers.companyId, companyId), inArray(optoutNumbers.phone, chunk)))
      ).map((r) => [r.phone, r]),
    );
    const fresh = chunk.filter((p) => !existing.has(p));
    if (fresh.length > 0) {
      await ctx.db.insert(optoutNumbers).values(
        fresh.map((phone) => ({
          companyId,
          phone,
          optedOutAt: items.get(phone)!,
          source: 'dinama_sync' as const,
        })),
      );
      added += fresh.length;
    }
    for (const phone of chunk) {
      const row = existing.get(phone);
      const at = items.get(phone)!;
      if (row?.removedAt && at > row.removedAt) {
        await ctx.db
          .update(optoutNumbers)
          .set({ removedAt: null, optedOutAt: at, source: 'dinama_sync' })
          .where(eq(optoutNumbers.id, row.id));
        reactivated += 1;
      }
    }
  }

  const truncated = res.total >= MAX_USERS_PER_CALL;
  if (truncated)
    ctx.logError?.(
      new Error(`Dinama devolvió ${res.total} ${res.total === 1 ? 'baja' : 'bajas'}`),
      `Las bajas de la empresa ${company.id} llegaron al tope de ${MAX_USERS_PER_CALL} por llamada; pueden faltar`,
    );
  await audit(ctx, {
    userId: actorUserId,
    action: 'optout.synced',
    entity: 'company',
    entityId: companyId,
    data: { fetched: res.optOuts.length, added, reactivated, skipped, truncated },
  });
  return { ok: true, fetched: res.optOuts.length, added, reactivated, skipped, truncated };
}

const lastRun = new Map<number, number>();

/** Sincroniza las empresas activas con API key cuya última sincronización pasó el intervalo configurado. */
export async function runOptOutSyncTick(ctx: AppContext): Promise<number> {
  const hours = ctx.config.OPTOUT_SYNC_INTERVAL_HOURS;
  if (!(hours > 0)) return 0;
  const due = (
    await ctx.db
      .select({ id: companies.id })
      .from(companies)
      .where(and(eq(companies.active, true), ne(companies.apiKeyEnc, '')))
  ).filter((c) => ctx.now().getTime() - (lastRun.get(c.id) ?? 0) >= hours * 3_600_000);
  for (const c of due) {
    lastRun.set(c.id, ctx.now().getTime());
    const r = await syncCompanyOptOuts(ctx, c.id);
    if (!r.ok)
      ctx.logError?.(new Error(r.error), `Falló la sincronización de bajas de la empresa ${c.id}`);
  }
  return due.length;
}
