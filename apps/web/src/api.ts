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
