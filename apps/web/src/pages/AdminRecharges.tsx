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
import { ActionBar, ErrorBox, Field, OkMsg, PageHead, Tabs, useAction, useTab } from '../ui';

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
  const [tab, setTab] = useTab(['nueva', 'historial'] as const);
  const empty = { companyId: '', productId: '', paymentDate: '', reference: '' };
  const touched = Object.values(form).some(Boolean);
  const clear = () => {
    setForm(empty);
    preview.reset();
    confirm.reset();
  };
  return (
    <>
      <PageHead
        title="Recargas"
        subtitle="Registre un pago: el saldo en Bs se calcula con la tasa BCV del día del pago."
      />
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { key: 'nueva', label: 'Nueva recarga' },
          { key: 'historial', label: 'Historial', count: history.data?.length },
        ]}
      />
      {tab === 'nueva' && (
        <>
          <form
            id="recharge-form"
            className="card stack"
            onSubmit={(e) => {
              e.preventDefault();
              preview.mutate(undefined);
            }}
          >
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
          </form>
          {p && (
            <div className="okmsg stack" style={{ marginTop: 14 }}>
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
            </div>
          )}
          <OkMsg show={confirm.isSuccess} when={confirm.submittedAt}>
            Recarga registrada.
          </OkMsg>
          <ActionBar
            form="recharge-form"
            okLabel={p ? 'Confirmar recarga' : 'Calcular'}
            cancelLabel="Limpiar"
            onOk={p ? () => confirm.mutate(undefined) : undefined}
            okDisabled={p ? confirm.isPending : preview.isPending}
            cancelDisabled={!touched}
            onCancel={clear}
            message={p ? 'Revisa el cálculo y confirma la recarga.' : undefined}
          />
        </>
      )}
      {tab === 'historial' && (
        <section className="card">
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
      )}
    </>
  );
}
