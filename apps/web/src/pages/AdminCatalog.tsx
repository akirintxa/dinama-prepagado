import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  del,
  get,
  patch,
  post,
  type BcvStatus,
  type OperatorCost,
  type Product,
  type Tariffs,
} from '../api';
import { decInput, decText, fmtBs, fmtDate, fmtInt, fmtUsd, OPERATOR_LABEL } from '../format';
import {
  ActionBar,
  ErrorBox,
  Field,
  OkMsg,
  PageHead,
  Pill,
  Tabs,
  useAction,
  useConfirm,
  useTab,
} from '../ui';

const OPS = ['digitel', 'movistar', 'movilnet'] as const;

function BcvCard() {
  const bcv = useQuery({ queryKey: ['bcv'], queryFn: () => get<BcvStatus>('/api/admin/bcv') });
  const [manual, setManual] = useState({ date: '', rate: '', reason: '' });
  const refresh = [['bcv'], ['operator-cost'], ['products']];
  const sync = useAction(
    () =>
      post<{ rate: string; rateDate: string; source: string; created: boolean }>(
        '/api/admin/bcv/sync',
      ),
    refresh,
    (r) => setSynced(r),
  );
  const [synced, setSynced] = useState<{
    rate: string;
    rateDate: string;
    source: string;
    created: boolean;
  } | null>(null);
  const save = useAction(
    () => post('/api/admin/bcv', { ...manual, rate: decText(manual.rate) }),
    refresh,
    () => setManual({ date: '', rate: '', reason: '' }),
  );
  const s = bcv.data;
  return (
    <section className="card stack">
      <h2>Tasa BCV</h2>
      {s?.stale && (
        <div className="warn-box">
          No hay tasa BCV para el {fmtDate(s.referenceDate)}. Consulte la fuente o cárguela a mano
          con un motivo; sin ella no se pueden registrar recargas.
        </div>
      )}
      {s?.current && (
        <p>
          Tasa vigente ({fmtDate(s.current.rateDate)}):{' '}
          <b className="num">
            {Number(s.current.rate).toLocaleString('es-VE', { minimumFractionDigits: 4 })}
          </b>{' '}
          <Pill tone={s.current.source === 'auto' ? 'ok' : 'warn'}>
            {s.current.source === 'auto' ? 'Automática (DolarApi)' : `Manual: ${s.current.reason}`}
          </Pill>
        </p>
      )}
      <div className="row">
        <button className="btn" onClick={() => sync.mutate(undefined)} disabled={sync.isPending}>
          Consultar tasa de hoy
        </button>
      </div>
      <ErrorBox error={bcv.error ?? sync.error} />
      <OkMsg show={sync.isSuccess && synced !== null} when={sync.submittedAt}>
        {synced?.created
          ? `Tasa actualizada: ${Number(synced.rate).toLocaleString('es-VE', { minimumFractionDigits: 4 })} Bs por USD.`
          : `Ya tienes la tasa de hoy (${Number(synced?.rate).toLocaleString('es-VE', { minimumFractionDigits: 4 })}, ${synced?.source === 'manual' ? 'cargada a mano' : 'automática'}); no hace falta consultar de nuevo.`}
      </OkMsg>
      <form
        id="bcv-form"
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate(undefined);
        }}
      >
        <h3>Cargar a mano</h3>
        <div className="form">
          <Field label="Fecha">
            <input
              type="date"
              value={manual.date}
              onChange={(e) => setManual({ ...manual, date: e.target.value })}
              required
            />
          </Field>
          <Field label="Tasa (Bs por USD)">
            <input
              inputMode="decimal"
              value={manual.rate}
              onChange={(e) => setManual({ ...manual, rate: e.target.value })}
              required
            />
          </Field>
          <Field label="Motivo">
            <input
              value={manual.reason}
              onChange={(e) => setManual({ ...manual, reason: e.target.value })}
              required
              minLength={3}
            />
          </Field>
        </div>
        <ErrorBox error={save.error} />
      </form>
      <ActionBar
        form="bcv-form"
        okLabel="Guardar tasa manual"
        dirty={Boolean(manual.date || manual.rate || manual.reason)}
        pending={save.isPending}
        onCancel={() => setManual({ date: '', rate: '', reason: '' })}
      />
      {s && s.recent.length > 0 && (
        <div className="tw">
          <table>
            <thead>
              <tr>
                <th>Fecha</th>
                <th className="r">Tasa</th>
                <th>Fuente</th>
              </tr>
            </thead>
            <tbody>
              {s.recent.slice(0, 7).map((r) => (
                <tr key={r.id}>
                  <td>{fmtDate(r.rateDate)}</td>
                  <td className="r num">
                    {Number(r.rate).toLocaleString('es-VE', { minimumFractionDigits: 4 })}
                  </td>
                  <td>{r.source === 'auto' ? 'Automática' : `Manual (${r.reason})`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function TariffsCard() {
  const tariffs = useQuery({
    queryKey: ['tariffs'],
    queryFn: () => get<Tariffs>('/api/admin/tariffs'),
  });
  const cost = useQuery({
    queryKey: ['operator-cost'],
    queryFn: () => get<OperatorCost>('/api/admin/operator-cost'),
  });
  const [form, setForm] = useState({ operator: 'digitel', rateBs: '', validFrom: '' });
  const add = useAction(
    () => post('/api/admin/tariffs', { ...form, rateBs: decText(form.rateBs) }),
    [['tariffs'], ['operator-cost'], ['products']],
    () => setForm({ ...form, rateBs: '', validFrom: '' }),
  );
  const t = tariffs.data;
  return (
    <section className="card stack">
      <h2>Tarifas de operadora (Bs por SMS)</h2>
      <p className="note">
        Se cargan por adelantado con su fecha de inicio. El costo de operadora en USD sale del
        promedio ponderado por el tráfico real de 30 días (sin tráfico, las tres pesan igual)
        dividido entre la tasa BCV de hoy.
      </p>
      <div className="tw">
        <table>
          <thead>
            <tr>
              <th>Operadora</th>
              <th className="r">Vigente hoy</th>
              <th>Desde</th>
            </tr>
          </thead>
          <tbody>
            {OPS.map((o) => (
              <tr key={o}>
                <td>{OPERATOR_LABEL[o]}</td>
                <td className="r num">{t?.current[o] ? fmtBs(t.current[o]!.rateBs) : '—'}</td>
                <td>{t?.current[o] ? fmtDate(t.current[o]!.validFrom) : 'Sin tarifa'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {t && t.scheduled.length > 0 && (
        <p className="note">
          Programadas:{' '}
          {t.scheduled
            .map(
              (r) =>
                `${OPERATOR_LABEL[r.operator]} ${fmtBs(r.rateBs)} desde ${fmtDate(r.validFrom)}`,
            )
            .join(' · ')}
        </p>
      )}
      {t && t.history.length > 0 && (
        <details className="note">
          <summary>Histórico de tarifas ({t.history.length})</summary>
          <table>
            <thead>
              <tr>
                <th>Operadora</th>
                <th className="r">Tarifa</th>
                <th>Desde</th>
              </tr>
            </thead>
            <tbody>
              {t.history.map((r) => (
                <tr key={r.id}>
                  <td>{OPERATOR_LABEL[r.operator]}</td>
                  <td className="r num">{fmtBs(r.rateBs)}</td>
                  <td>{fmtDate(r.validFrom)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
      <p>
        Costo de operadora:{' '}
        <b className="num">{cost.data?.usdPerSms ? fmtUsd(cost.data.usdPerSms) : '—'}</b> por SMS
        {!cost.data?.usdPerSms && (
          <span className="note"> (faltan tarifas de las 3 operadoras o la tasa BCV)</span>
        )}
      </p>
      <form
        id="tariff-form"
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate(undefined);
        }}
      >
        <h3>Agregar tarifa</h3>
        <div className="form">
          <Field label="Operadora">
            <select
              value={form.operator}
              onChange={(e) => setForm({ ...form, operator: e.target.value })}
            >
              {OPS.map((o) => (
                <option key={o} value={o}>
                  {OPERATOR_LABEL[o]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Tarifa (Bs por SMS)">
            <input
              inputMode="decimal"
              value={form.rateBs}
              onChange={(e) => setForm({ ...form, rateBs: e.target.value })}
              required
            />
          </Field>
          <Field label="Vigente desde">
            <input
              type="date"
              value={form.validFrom}
              onChange={(e) => setForm({ ...form, validFrom: e.target.value })}
              required
            />
          </Field>
        </div>
        <ErrorBox error={tariffs.error ?? add.error} />
      </form>
      <ActionBar
        form="tariff-form"
        okLabel="Guardar tarifa"
        dirty={Boolean(form.rateBs || form.validFrom)}
        pending={add.isPending}
        onCancel={() => setForm({ operator: 'digitel', rateBs: '', validFrom: '' })}
      />
    </section>
  );
}

function ProductsCard() {
  const products = useQuery({
    queryKey: ['products'],
    queryFn: () => get<Product[]>('/api/admin/products'),
  });
  const [form, setForm] = useState({ id: 0, name: '', volume: '', priceUsd: '' });
  const reset = () => setForm({ id: 0, name: '', volume: '', priceUsd: '' });
  const save = useAction(
    () => {
      const body = {
        name: form.name,
        volume: Number(form.volume),
        priceUsd: decText(form.priceUsd),
      };
      return form.id
        ? patch(`/api/admin/products/${form.id}`, body)
        : post('/api/admin/products', body);
    },
    [['products']],
    reset,
  );
  const remove = useAction((id: number) => del(`/api/admin/products/${id}`), [['products']]);
  const [ask, dialog] = useConfirm();
  return (
    <section className="card stack">
      <h2>Productos (bolsas de monto fijo)</h2>
      <p className="note">
        La participación de Dinama es el precio menos el costo de operadora del volumen. Borrar un
        producto solo lo retira de las recargas nuevas; los lotes ya recargados no cambian.
      </p>
      <div className="tw">
        <table>
          <thead>
            <tr>
              <th>Bolsa</th>
              <th className="r">Volumen</th>
              <th className="r">Precio</th>
              <th className="r">Costo operadora</th>
              <th className="r">Participación Dinama</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {products.data?.map((p) => (
              <tr key={p.id}>
                <td>{p.name}</td>
                <td className="r num">{fmtInt(p.volume)}</td>
                <td className="r num">{fmtUsd(p.priceUsd)}</td>
                <td className="r num">{fmtUsd(p.operatorCostUsd)}</td>
                <td className="r num">{fmtUsd(p.shareUsd)}</td>
                <td className="actions">
                  <button
                    className="btn sm"
                    onClick={() =>
                      setForm({
                        id: p.id,
                        name: p.name,
                        volume: String(p.volume),
                        priceUsd: decInput(p.priceUsd),
                      })
                    }
                  >
                    Editar
                  </button>
                  <button
                    className="btn sm dng"
                    onClick={() =>
                      ask({
                        message: `¿Borrar "${p.name}"? Solo se retira de las recargas nuevas.`,
                        okLabel: 'Borrar',
                        onYes: () =>
                          remove.mutate(p.id, {
                            onSuccess: () => {
                              if (form.id === p.id) {
                                reset();
                                save.reset();
                              }
                            },
                          }),
                      })
                    }
                  >
                    Borrar
                  </button>
                </td>
              </tr>
            ))}
            {products.isSuccess && products.data.length === 0 && (
              <tr>
                <td colSpan={6} className="note">
                  Sin productos.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <form
        id="product-form"
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate(undefined);
        }}
      >
        <h3>{form.id ? 'Editar producto' : 'Nuevo producto'}</h3>
        <div className="form">
          <Field label="Nombre">
            <input
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              required
            />
          </Field>
          <Field label="Volumen (SMS)">
            <input
              inputMode="numeric"
              value={form.volume}
              onChange={(e) => setForm({ ...form, volume: e.target.value })}
              required
            />
          </Field>
          <Field label="Precio (USD)">
            <input
              inputMode="decimal"
              value={form.priceUsd}
              onChange={(e) => setForm({ ...form, priceUsd: e.target.value })}
              required
            />
          </Field>
        </div>
        <ErrorBox error={products.error ?? save.error ?? remove.error} />
      </form>
      <ActionBar
        form="product-form"
        okLabel={form.id ? 'Guardar cambios' : 'Crear producto'}
        dirty={Boolean(form.name || form.volume || form.priceUsd)}
        pending={save.isPending}
        onCancel={reset}
      />
      {dialog}
    </section>
  );
}

export function AdminCatalog() {
  const [tab, setTab] = useTab(['bcv', 'tarifas', 'productos'] as const);
  return (
    <>
      <PageHead
        title="Tasa BCV, tarifas y productos"
        subtitle="La base del cálculo de costos y de cada recarga."
      />
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { key: 'bcv', label: 'Tasa BCV' },
          { key: 'tarifas', label: 'Tarifas' },
          { key: 'productos', label: 'Productos' },
        ]}
      />
      {tab === 'bcv' && <BcvCard />}
      {tab === 'tarifas' && <TariffsCard />}
      {tab === 'productos' && <ProductsCard />}
    </>
  );
}
