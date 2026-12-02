// Solo para mostrar: los cálculos de dinero se hacen en el servidor con decimales exactos.
const bs = new Intl.NumberFormat('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const usd = new Intl.NumberFormat('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const int = new Intl.NumberFormat('es-VE');

export const fmtBs = (v: string | null | undefined) =>
  v == null ? '—' : `Bs ${bs.format(Number(v))}`;
export const fmtUsd = (v: string | null | undefined) =>
  v == null ? '—' : `USD ${usd.format(Number(v))}`;
/** Para mostrar un monto del servidor (100.2500) dentro de un campo editable con coma decimal (100,25). */
export const decInput = (v: string) =>
  (v.includes('.') ? v.replace(/0+$/, '').replace(/\.$/, '') : v).replace('.', ',');
/** Acepta montos escritos a la venezolana (925,35 o 1.234,50) y los envía como texto con punto decimal. */
export const decText = (v: string) => {
  const t = v.trim().replace(/\s/g, '');
  return t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t;
};
export const fmtInt = (v: number) => int.format(v);
export const fmtUnit = (v: string) =>
  `Bs ${Number(v).toLocaleString('es-VE', { minimumFractionDigits: 4, maximumFractionDigits: 8 })}`;
export const fmtDate = (v: string | null | undefined) =>
  v
    ? new Date(v.length === 10 ? `${v}T12:00:00` : v).toLocaleDateString('es-VE', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      })
    : '—';
export const fmtDateTime = (v: string | null | undefined) =>
  v ? new Date(v).toLocaleString('es-VE', { dateStyle: 'short', timeStyle: 'short' }) : 'Nunca';

export const ROLE_LABEL = {
  dinama_admin: 'Admin Dinama',
  company_admin: 'Admin de empresa',
  company_user: 'Usuario',
} as const;

export const OPERATOR_LABEL = {
  digitel: 'Digitel',
  movistar: 'Movistar',
  movilnet: 'Movilnet',
} as const;
