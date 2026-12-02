import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ApiError,
  get,
  post,
  type Company,
  type Product,
  type RechargePreview,
  type RechargeRow,
} from '../api';
import { fmtBs, fmtDate, fmtInt, fmtUnit } from '../format';
import { ErrorBox, Field, OkMsg, PageHead, useAction } from '../ui';

export function AdminRecharges() {
  const companies = useQuery({
    queryKey: ['companies', ''],
    queryFn: () => get<Company[]>('/api/admin/companies'),
  });
  const products = useQuery({
    queryKey: ['products'],
    queryFn: () => get<Product[]>('/api/admin/products'),
  });
  const history = useQuery({
    queryKey: ['admin-recharges'],
    queryFn: () => get<RechargeRow[]>('/api/admin/recharges'),
  });
  const [form, setForm] = useState({
    companyId: '',
    productId: '',
    paymentDate: '',
    reference: '',
  });
  const body = () => ({
    companyId: Number(form.companyId),
    productId: Number(form.productId),
    reference: form.reference,
    ...(form.paymentDate ? { paymentDate: form.paymentDate } : {}),
  });
  const preview = useAction(() => post<RechargePreview>('/api/admin/recharges/preview', body()));
  const confirm = useAction(
    () => post<RechargePreview>('/api/admin/recharges', body()),
    [['admin-recharges'], ['companies'], ['company']],
    () => {
      setForm({ ...form, reference: '' });
      preview.reset();
    },
  );
  const p = preview.data;
  const missingBcv = preview.error instanceof ApiError && preview.error.code === 'bcv_rate_missing';
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => {
    setForm({ ...form, [k]: e.target.value });
    preview.reset();
  };
  const companyName = (id?: number) => companies.data?.find((c) => c.id === id)?.name ?? `#${id}`;
  return (
    <>
      <PageHead
        title="Recargas"
        subtitle="Registre un pago: el saldo en Bs se calcula con la tasa BCV del día del pago."
      />
      <div className="grid g2">
        <form
          className="card stack"
          onSubmit={(e) => {
            e.preventDefault();
            preview.mutate(undefined);
          }}
        >
          <h2>Nueva recarga</h2>
          <div className="form">
            <Field label="Empresa">
              <select value={form.companyId} onChange={set('companyId')} required>
                <option value="">Seleccione…</option>
                {companies.data?.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Bolsa">
              <select value={form.productId} onChange={set('productId')} required>
                <option value="">Seleccione…</option>
                {products.data?.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name} · USD {x.priceUsd}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Fecha del pago (vacío = hoy)">
              <input type="date" value={form.paymentDate} onChange={set('paymentDate')} />
            </Field>
            <Field label="Referencia del pago">
              <input value={form.reference} onChange={set('reference')} required />
            </Field>
          </div>
          <ErrorBox error={preview.error ?? confirm.error} />
          {missingBcv && (
            <p className="note">
              Cargue la tasa en{' '}
              <Link className="lnk" to="/admin/catalogo">
                Tasa BCV, tarifas y productos
              </Link>{' '}
              y vuelva a calcular.
            </p>
          )}
          <div>
            <button className="btn" disabled={preview.isPending}>
              Calcular
            </button>
          </div>
          {p && (
            <div className="okmsg stack">
              <b>
                {p.company.name} · {p.product.name}
              </b>
              <span>
                Tasa BCV del {fmtDate(p.bcvRateDate)}:{' '}
                <b className="num">
                  {Number(p.bcvRate).toLocaleString('es-VE', { minimumFractionDigits: 4 })}
                </b>
              </span>
              {p.bcvFallbackFrom && (
                <span className="note">
                  El {fmtDate(p.bcvFallbackFrom)} no tiene tasa BCV propia: se usa la última
                  disponible anterior ({fmtDate(p.bcvRateDate)}).
                </span>
              )}
              <span>
                Saldo que se acredita: <b className="num">{fmtBs(p.amountBs)}</b>
              </span>
              <span>
                Precio por SMS: <b className="num">{fmtUnit(p.unitPriceBs)}</b> ·{' '}
                {fmtInt(p.product.volume)} SMS
              </span>
              <div>
                <button
                  type="button"
                  className="btn pri"
                  onClick={() => confirm.mutate(undefined)}
                  disabled={confirm.isPending}
                >
                  Confirmar recarga
                </button>
              </div>
            </div>
          )}
          <OkMsg show={confirm.isSuccess} when={confirm.submittedAt}>
            Recarga registrada.
          </OkMsg>
        </form>
        <section className="card">
          <h2>Últimas recargas</h2>
          <div className="tw">
            <table>
              <thead>
                <tr>
                  <th>Pago</th>
                  <th>Empresa</th>
                  <th>Bolsa</th>
                  <th>Referencia</th>
                  <th className="r">Bs</th>
                </tr>
              </thead>
              <tbody>
                {history.data?.map((r) => (
                  <tr key={r.id}>
                    <td>{fmtDate(r.paymentDate)}</td>
                    <td>{companyName(r.companyId)}</td>
                    <td>{r.productName}</td>
                    <td className="mono">{r.paymentRef}</td>
                    <td className="r num">{fmtBs(r.amountBs)}</td>
                  </tr>
                ))}
                {history.isSuccess && history.data.length === 0 && (
                  <tr>
                    <td colSpan={5} className="note">
                      Sin recargas.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </>
  );
}
