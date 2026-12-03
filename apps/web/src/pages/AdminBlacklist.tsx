import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  get,
  post,
  type Company,
  type OptoutBulkResult,
  type OptoutList,
  type OptoutSyncResult,
} from '../api';
import { fmtDateTime, fmtInt, plural } from '../format';
import { ActionBar, ErrorBox, Field, OkMsg, PageHead, Pill, Tabs, useAction, useTab } from '../ui';

const TABS = ['lista', 'agregar', 'carga', 'dinama'] as const;
const SOURCE_LABEL = {
  dinama_sync: 'Dinama',
  initial_load: 'Carga inicial',
  manual: 'Manual',
} as const;
const PAGE = 100;

/** Lista negra por empresa (RF-39, 40): los números que no deben recibir mensajes. */
export function AdminBlacklist() {
  const [tab, setTab] = useTab(TABS);
  const [companyId, setCompanyId] = useState<number | ''>('');
  const [search, setSearch] = useState('');
  const [showRemoved, setShowRemoved] = useState(false);
  const [offset, setOffset] = useState(0);
  const [confirmId, setConfirmId] = useState<number | null>(null);
  const [phone, setPhone] = useState('');
  const [bulk, setBulk] = useState('');
  const [bulkResult, setBulkResult] = useState<OptoutBulkResult | null>(null);
  const [syncResult, setSyncResult] = useState<OptoutSyncResult | null>(null);

  const companies = useQuery({
    queryKey: ['companies', ''],
    queryFn: () => get<Company[]>('/api/admin/companies'),
  });
  const list = useQuery({
    queryKey: ['optouts', companyId, search, showRemoved, offset],
    queryFn: () => {
      const q = new URLSearchParams({ limit: String(PAGE), offset: String(offset) });
      if (companyId !== '') q.set('companyId', String(companyId));
      if (/\d/.test(search)) q.set('search', search.trim());
      if (showRemoved) q.set('includeRemoved', 'true');
      return get<OptoutList>(`/api/admin/optouts?${q}`);
    },
  });
  const refresh = [['optouts']];
  const remove = useAction(
    (id: number) => post(`/api/admin/optouts/${id}/remove`),
    refresh,
    () => setConfirmId(null),
  );
  const add = useAction(
    () => post('/api/admin/optouts', { companyId, phone }),
    refresh,
    () => setPhone(''),
  );
  const load = useAction(
    () => post<OptoutBulkResult>('/api/admin/optouts/bulk', { companyId, phones: bulk }),
    refresh,
    (r) => {
      setBulkResult(r);
      setBulk('');
    },
  );
  const sync = useAction(
    () => post<OptoutSyncResult>(`/api/admin/companies/${companyId}/optout-sync`),
    refresh,
    setSyncResult,
  );

  const total = list.data?.total ?? 0;
  const selected = companies.data?.find((c) => c.id === companyId);
  const needCompany = companyId === '';

  const picker = (
    <Field label="Empresa">
      <select
        value={companyId}
        onChange={(e) => {
          setCompanyId(e.target.value === '' ? '' : Number(e.target.value));
          setOffset(0);
          setBulkResult(null);
          setSyncResult(null);
        }}
      >
        <option value="">{tab === 'lista' ? 'Todas las empresas' : 'Elija una empresa'}</option>
        {companies.data?.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
    </Field>
  );

  return (
    <>
      <PageHead
        title="Lista negra"
        subtitle="Números que no recibirán mensajes de la empresa. Dinama los informa cuando alguien se da de baja."
      />
      <Tabs
        tabs={[
          { key: 'lista', label: 'Bloqueados', count: list.data ? fmtInt(total) : undefined },
          { key: 'agregar', label: 'Agregar' },
          { key: 'carga', label: 'Carga inicial' },
          { key: 'dinama', label: 'Sincronizar con Dinama' },
        ]}
        value={tab}
        onChange={setTab}
      />

      {tab === 'lista' && (
        <section className="card stack">
          <div className="form">
            {picker}
            <Field label="Buscar número">
              <input
                inputMode="numeric"
                value={search}
                placeholder="Ej.: 4121234567"
                onChange={(e) => {
                  setSearch(e.target.value);
                  setOffset(0);
                }}
              />
            </Field>
          </div>
          <label className="row">
            <input
              type="checkbox"
              checked={showRemoved}
              onChange={(e) => {
                setShowRemoved(e.target.checked);
                setOffset(0);
              }}
            />{' '}
            Mostrar también los que ya se quitaron
          </label>
          {search.trim() !== '' && !/\d/.test(search) && (
            <div className="warn-box">Escribe al menos un dígito para buscar por número.</div>
          )}
          <ErrorBox error={list.error ?? remove.error} />
          {list.data && list.data.rows.length === 0 && (
            <p className="muted">No hay números en la lista negra con estos filtros.</p>
          )}
          {list.data && list.data.rows.length > 0 && (
            <div className="tw">
              <table>
                <thead>
                  <tr>
                    <th>Número</th>
                    <th>Empresa</th>
                    <th>Desde</th>
                    <th>Origen</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {list.data.rows.map((r) => (
                    <tr key={r.id}>
                      <td className="num">{r.phone}</td>
                      <td>{r.companyName}</td>
                      <td>{fmtDateTime(r.optedOutAt)}</td>
                      <td>{SOURCE_LABEL[r.source]}</td>
                      <td className="r">
                        {r.removedAt ? (
                          <Pill tone="warn">Quitado {fmtDateTime(r.removedAt)}</Pill>
                        ) : confirmId === r.id ? (
                          <span className="row">
                            <button
                              className="btn"
                              disabled={remove.isPending}
                              onClick={() => remove.mutate(r.id)}
                            >
                              Sí, quitar
                            </button>
                            <button className="btn ghost" onClick={() => setConfirmId(null)}>
                              No
                            </button>
                          </span>
                        ) : (
                          <button className="btn ghost" onClick={() => setConfirmId(r.id)}>
                            Quitar
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {total > PAGE && (
            <div className="row">
              <button
                className="btn ghost"
                disabled={offset === 0}
                onClick={() => setOffset(Math.max(0, offset - PAGE))}
              >
                Anterior
              </button>
              <span className="muted">
                {fmtInt(offset + 1)}–{fmtInt(Math.min(offset + PAGE, total))} de {fmtInt(total)}
              </span>
              <button
                className="btn ghost"
                disabled={offset + PAGE >= total}
                onClick={() => setOffset(offset + PAGE)}
              >
                Siguiente
              </button>
            </div>
          )}
        </section>
      )}

      {tab === 'agregar' && (
        <>
          <section className="card stack">
            <h2>Agregar un número</h2>
            <form
              id="optout-add"
              className="stack"
              onSubmit={(e) => {
                e.preventDefault();
                add.mutate(undefined);
              }}
            >
              <div className="form">
                {picker}
                <Field label="Teléfono (móvil de Venezuela)">
                  <input
                    inputMode="tel"
                    value={phone}
                    placeholder="04121234567"
                    onChange={(e) => setPhone(e.target.value)}
                    required
                  />
                </Field>
              </div>
              <ErrorBox error={add.error} />
              <OkMsg show={add.isSuccess} when={add.submittedAt}>
                Número agregado a la lista negra.
              </OkMsg>
            </form>
            <ActionBar
              form="optout-add"
              okLabel="Agregar número"
              dirty={Boolean(phone)}
              pending={add.isPending}
              okDisabled={needCompany || !phone.trim()}
              onCancel={() => setPhone('')}
            />
          </section>
        </>
      )}

      {tab === 'carga' && (
        <>
          <section className="card stack">
            <h2>Carga inicial</h2>
            <p className="muted">
              Pegue los números que ya estaban dados de baja, uno por línea (también se aceptan
              separados por coma). Los que ya estén en la lista no se repiten.
            </p>
            <div className="form">{picker}</div>
            <form
              id="optout-bulk"
              className="stack"
              onSubmit={(e) => {
                e.preventDefault();
                load.mutate(undefined);
              }}
            >
              <textarea
                rows={8}
                value={bulk}
                placeholder={'04121234567\n04141234567'}
                onChange={(e) => setBulk(e.target.value)}
                required
              />
              <ErrorBox error={load.error} />
            </form>
            {bulkResult && (
              <div className="okmsg">
                <p>
                  Agregados: {fmtInt(bulkResult.added)} · Reactivados:{' '}
                  {fmtInt(bulkResult.reactivated)} · Ya estaban: {fmtInt(bulkResult.already)} ·
                  Inválidos: {fmtInt(bulkResult.invalidCount)}
                </p>
                {bulkResult.invalidCount > 0 && (
                  <p className="muted">
                    No se pudieron leer: {bulkResult.invalid.join(', ')}
                    {bulkResult.invalidCount > bulkResult.invalid.length ? '…' : ''}
                  </p>
                )}
              </div>
            )}
            <ActionBar
              form="optout-bulk"
              okLabel="Cargar lista"
              dirty={Boolean(bulk)}
              pending={load.isPending}
              okDisabled={needCompany || !bulk.trim()}
              onCancel={() => setBulk('')}
            />
          </section>
        </>
      )}

      {tab === 'dinama' && (
        <section className="card stack">
          <h2>Sincronizar con Dinama</h2>
          <p className="muted">
            Consulta a Dinama las bajas de los últimos 15 días y las agrega a la lista negra. Esto
            también se hace solo cada día; use el botón si necesita verlo ya.
          </p>
          <div className="form">{picker}</div>
          <div className="row">
            <button
              className="btn"
              disabled={needCompany || sync.isPending}
              onClick={() => sync.mutate(undefined)}
            >
              {sync.isPending ? 'Consultando…' : 'Sincronizar ahora'}
            </button>
          </div>
          <ErrorBox error={sync.error} />
          {syncResult && selected && (
            <div className="okmsg">
              <p>
                {selected.name}: Dinama informó {plural(syncResult.fetched, 'baja', 'bajas')}.
                Nuevas: {fmtInt(syncResult.added)} · Reactivadas: {fmtInt(syncResult.reactivated)} ·
                Se ignoraron: {fmtInt(syncResult.skipped)}.
              </p>
              {syncResult.truncated && (
                <p className="warn-box">
                  Dinama devolvió el máximo de resultados (15.000); puede haber más bajas sin traer.
                  Vuelva a sincronizar más tarde.
                </p>
              )}
            </div>
          )}
        </section>
      )}
    </>
  );
}
