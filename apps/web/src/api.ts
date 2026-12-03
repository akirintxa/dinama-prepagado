export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export async function api<T = unknown>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin',
  });
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => ({}))) as {
    error?: { code?: string; message?: string };
  };
  if (!res.ok) {
    if (res.status === 403) window.dispatchEvent(new Event('dinama:forbidden'));
    const { code, message, ...extra } = (data.error ?? {}) as Record<string, unknown>;
    throw new ApiError(
      res.status,
      String(code ?? 'error'),
      String(message ?? 'Error inesperado'),
      extra,
    );
  }
  return data as T;
}

export const get = <T>(url: string) => api<T>('GET', url);
export const post = <T>(url: string, body?: unknown) => api<T>('POST', url, body ?? {});
export const patch = <T>(url: string, body: unknown) => api<T>('PATCH', url, body);
export const del = <T>(url: string) => api<T>('DELETE', url);

// --- Tipos de las respuestas (los montos llegan como texto para no perder precisión) ---
export type Role = 'dinama_admin' | 'company_admin' | 'company_user';

export interface Me {
  id: number;
  email: string;
  name: string;
  role: Role;
  company: { id: number; name: string; active: boolean; maxUsers: number } | null;
  /** Fuera de producción y apuntando a Dinama real (no al simulador): los envíos son de verdad. */
  warnRealDinama?: boolean;
}

export interface Balance {
  rechargedBs: string;
  consumedBs: string;
  reservedBs: string;
  availableBs: string;
  availableSms: number;
  lots: Array<{
    id: number;
    productName: string;
    balanceBs: string;
    unitPriceBs: string;
    createdAt: string;
  }>;
}

export interface Company {
  id: number;
  rif: string;
  name: string;
  contact: string;
  serviceSid: string;
  keyword: string;
  active: boolean;
  maxUsers: number;
  overdraftLimitBs: string;
  hasApiKey: boolean;
  webhookPath: string;
  balanceBs?: string;
  activeUsers?: number;
}

export interface UserRow {
  id: number;
  companyId: number | null;
  email: string;
  name: string;
  role: Role;
  active: boolean;
  locked: boolean;
  pendingPassword: boolean;
  lastLoginAt: string | null;
}

export interface Product {
  id: number;
  name: string;
  volume: number;
  priceUsd: string;
  operatorCostUsd: string | null;
  shareUsd: string | null;
}

export interface BcvRow {
  id: number;
  rateDate: string;
  rate: string;
  source: 'auto' | 'manual';
  reason: string | null;
}

export interface BcvStatus {
  today: string;
  referenceDate: string;
  stale: boolean;
  current: BcvRow | null;
  recent: BcvRow[];
}

export interface RateRow {
  id: number;
  operator: 'digitel' | 'movistar' | 'movilnet';
  rateBs: string;
  validFrom: string;
}

export interface Tariffs {
  today: string;
  current: Record<string, { rateBs: string; validFrom: string } | null>;
  scheduled: RateRow[];
  history: RateRow[];
}

export interface OperatorCost {
  bcv: { date: string; rate: string } | null;
  avgBs: string | null;
  usdPerSms: string | null;
}

export interface RechargePreview {
  company: { id: number; name: string };
  product: { id: number; name: string; volume: number; priceUsd: string };
  paymentDate: string;
  bcvRateDate: string;
  bcvFallbackFrom: string | null;
  bcvRate: string;
  amountBs: string;
  unitPriceBs: string;
}

export interface RechargeRow {
  id: number;
  companyId?: number;
  productName: string;
  volume: number;
  paymentDate: string;
  paymentRef: string;
  amountBs: string;
  unitPriceBs: string;
  bcvRate?: string;
  createdAt: string;
}

export type ShipmentStatus =
  | 'validating'
  | 'ready'
  | 'rejected'
  | 'failed'
  | 'scheduled'
  | 'processing'
  | 'sent'
  | 'suspended'
  | 'discarded';

export interface ShipmentSummary {
  templateType: string;
  totalRows: number;
  valid: number;
  invalid: number;
  duplicates: number;
  blacklisted: number;
  totalSegments: number;
  duplicateSegments: number;
  requiresSegmentAcceptance: boolean;
  costBs: string | null;
  availableBs: string;
  balanceAfterBs: string | null;
  sufficient: boolean;
  shortfallBs: string | null;
  shortfallSegments: number;
  /** Costo y saldo si se incluyen los duplicados; null sin duplicados (los resúmenes viejos no lo traen). */
  withDuplicates?: {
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

export interface RejectedSummary {
  totalHits: number;
  hits: Array<{ rowNumber: number; phrases: string[] }>;
}

export interface DeliveryCounts {
  queued: number;
  sent: number;
  confirmed: number;
  error: number;
}

export interface Shipment {
  id: number;
  externalRef: string;
  category: string;
  fileName: string;
  status: ShipmentStatus;
  summary: ShipmentSummary | RejectedSummary | null;
  errorMessage: string | null;
  scheduledAt: string | null;
  includeDuplicates: boolean;
  billedSegments: number | null;
  billedBs: string | null;
  createdAt: string;
  delivery: DeliveryCounts | null;
}

export interface ShipmentListRow extends Omit<Shipment, 'summary'> {
  responsible: string;
  counts: { valid: number | null; segments: number | null };
  /** Lo que ya se devolvió al saldo de este envío. */
  refundedBs?: string;
}

/** Sube un archivo como multipart/form-data (sin Content-Type: el navegador pone el boundary). */
export async function upload<T>(url: string, file: File, fields: Record<string, string> = {}) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) if (v) form.append(k, v);
  form.append('file', file);
  const res = await fetch(url, { method: 'POST', body: form, credentials: 'same-origin' });
  const data = (await res.json().catch(() => ({}))) as {
    error?: { code?: string; message?: string };
  };
  if (!res.ok) {
    if (res.status === 403) window.dispatchEvent(new Event('dinama:forbidden'));
    const { code, message, ...extra } = (data.error ?? {}) as Record<string, unknown>;
    throw new ApiError(
      res.status,
      String(code ?? 'error'),
      String(message ?? 'Error inesperado'),
      extra,
    );
  }
  return data as T;
}

export interface OptoutRow {
  id: number;
  companyId: number;
  companyName: string;
  phone: string;
  optedOutAt: string;
  source: 'dinama_sync' | 'initial_load' | 'manual';
  removedAt: string | null;
}

export interface OptoutList {
  total: number;
  rows: OptoutRow[];
}

export interface OptoutBulkResult {
  added: number;
  reactivated: number;
  already: number;
  invalid: string[];
  invalidCount: number;
}

export interface OptoutSyncResult {
  ok: boolean;
  fetched: number;
  added: number;
  reactivated: number;
  skipped: number;
  truncated?: boolean;
}

export interface ForbiddenPhrase {
  id: number;
  phrase: string;
  active: boolean;
  createdAt: string;
}

export type ReviewStatus = 'pending' | 'contacted' | 'false_positive' | 'confirmed';

export interface RejectedUpload {
  id: number;
  companyId: number;
  companyName: string;
  userName: string;
  userEmail: string;
  shipmentId: number | null;
  fileName: string;
  rows: Array<{ rowNumber: number; phrases: string[] }>;
  reviewStatus: ReviewStatus;
  mailSentAt: string | null;
  createdAt: string;
}
