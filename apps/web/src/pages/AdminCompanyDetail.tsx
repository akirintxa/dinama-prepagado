import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { del, get, patch, type Balance, type Company } from '../api';
import { decInput, decText, fmtBs, fmtDate, fmtInt, fmtUnit } from '../format';
import { useMe } from '../auth';
import {
  ActionBar,
  ErrorBox,
  Field,
  initials,
  OkMsg,
  PageHead,
  Pill,
  Switch,
  Tabs,
  useAction,
  useConfirm,
  useTab,
} from '../ui';
import { UserManager } from './UserManager';

type Detail = Company & { balance: Balance };

export function AdminCompanyDetail() {
  const { id } = useParams();
  const { data: me } = useMe();
  const qc = useQueryClient();
  const inviteFailed = (useLocation().state as { inviteFailed?: boolean } | null)?.inviteFailed;
  const detail = useQuery({
    queryKey: ['company', id],
    queryFn: () => get<Detail>(`/api/admin/companies/${id}`),
  });
  const c = detail.data;
  const [tab, setTab] = useTab(['resumen', 'datos', 'conexion', 'usuarios', 'avanzado'] as const);
  const initial = useMemo(
    () => ({
      name: c?.name ?? '',
      contact: c?.contact ?? '',
      serviceSid: c?.serviceSid ?? '',
      keyword: c?.keyword ?? '',
      apiKey: '',
      maxUsers: c?.maxUsers ?? 2,
      overdraftLimitBs: c ? decInput(c.overdraftLimitBs) : '0',
    }),
    [c],
  );
  const [form, setForm] = useState(initial);
  useEffect(() => setForm(initial), [initial]);
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);
  const save = useAction(
    () => {
      const { apiKey, ...rest } = form;
      return patch(`/api/admin/companies/${id}`, {
        ...rest,
        overdraftLimitBs: decText(rest.overdraftLimitBs),
        ...(apiKey ? { apiKey } : {}),
      });
    },
    [['company', id], ['companies']],
    // La clave guardada nunca se vuelve a mostrar: se vacía el campo para que no quede "sin guardar" (QA-006).
    () => setForm((f) => ({ ...f, apiKey: '' })),
  );
  const toggle = useAction(
    () => patch(`/api/admin/companies/${id}`, { active: !c?.active }),
    [['company', id], ['companies']],
  );
  const nav = useNavigate();
  const [ask, dialog] = useConfirm();
  const remove = useAction(
    () => del(`/api/admin/companies/${id}`),
    [['companies']],
    () => nav('/admin/empresas'),
  );
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm({ ...form, [k]: k === 'maxUsers' ? Number(e.target.value) : e.target.value });
  if (!c) return <ErrorBox error={detail.error} />;
  const askToggle = (next: boolean) => {
    if (next) toggle.mutate(undefined);
    else
      ask({
        message: `¿Desactivar "${c.name}"? No podrá enviar mensajes hasta que la actives de nuevo. Su saldo, usuarios e historial se conservan.`,
        okLabel: 'Desactivar',
        onYes: () => toggle.mutate(undefined),
      });
  };
  return (
    <>
      <Link className="lnk" to="/admin/empresas">
        ← Empresas
      </Link>
      <PageHead
        avatar={initials(c.name)}
        title={c.name}
        subtitle={`${c.rif} · keyword ${c.keyword || '—'}`}
      >
        <span className="status">
          {c.active ? <Pill tone="ok">Activa</Pill> : <Pill tone="mut">Inactiva</Pill>}
          <Switch
            checked={c.active}
            onChange={askToggle}
            disabled={toggle.isPending}
            label={c.active ? 'Desactivar empresa' : 'Activar empresa'}
          />
        </span>
      </PageHead>
      {inviteFailed && (
        <div className="warn-box" style={{ marginBottom: 14 }}>
          La empresa se creó, pero el correo de invitación al admin no pudo enviarse. Use "Reenviar
          invitación" en la lista de usuarios.
        </div>
      )}
      <ErrorBox error={toggle.error ?? remove.error} />
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { key: 'resumen', label: 'Resumen' },
          { key: 'datos', label: 'Datos' },
          { key: 'conexion', label: 'Conexión Dinama' },
          { key: 'usuarios', label: 'Usuarios', count: `${c.activeUsers ?? 0}/${c.maxUsers}` },
          { key: 'avanzado', label: 'Avanzado' },
        ]}
      />
      {tab === 'resumen' && (
        <>
          <div className="grid g4" style={{ marginBottom: 18 }}>
            <div className="card kpi hero">
              <div className="l">Saldo disponible</div>
              <div className="v num">{fmtBs(c.balance.availableBs)}</div>
              <div className="s">≈ {fmtInt(c.balance.availableSms)} SMS</div>
            </div>
            <div className="card kpi">
              <div className="l">Recargado</div>
              <div className="v num">{fmtBs(c.balance.rechargedBs)}</div>
            </div>
            <div className="card kpi">
              <div className="l">Consumido</div>
              <div className="v num">{fmtBs(c.balance.consumedBs)}</div>
            </div>
            <div className="card kpi">
              <div className="l">Usuarios activos</div>
              <div className="v num">
                {c.activeUsers}/{c.maxUsers}
              </div>
            </div>
          </div>
          <section className="card">
            <h2>Lotes con saldo</h2>
            <div className="tw">
              <table>
                <thead>
                  <tr>
                    <th>Bolsa</th>
                    <th>Fecha</th>
                    <th className="r">Precio por SMS</th>
                    <th className="r">Saldo</th>
                  </tr>
                </thead>
                <tbody>
                  {c.balance.lots.map((l) => (
                    <tr key={l.id}>
                      <td>{l.productName}</td>
                      <td>{fmtDate(l.createdAt)}</td>
                      <td className="r num">{fmtUnit(l.unitPriceBs)}</td>
                      <td className="r num">{fmtBs(l.balanceBs)}</td>
                    </tr>
                  ))}
                  {c.balance.lots.length === 0 && (
                    <tr>
                      <td colSpan={4} className="note">
                        Sin recargas. Regístrelas en "Recargas".
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
      {(tab === 'datos' || tab === 'conexion') && (
        <form
          id="company-form"
          className="card stack"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(undefined);
          }}
        >
          {tab === 'datos' ? (
            <div className="form">
              <Field label="Razón social">
                <input value={form.name} onChange={set('name')} required />
              </Field>
              <Field label="Contacto">
                <input value={form.contact} onChange={set('contact')} />
              </Field>
              <Field label="Máximo de usuarios (1 a 3)">
                <select value={form.maxUsers} onChange={set('maxUsers')}>
                  <option value={1}>1</option>
                  <option value={2}>2</option>
                  <option value={3}>3</option>
                </select>
              </Field>
              <Field label="Sobregiro permitido (Bs)">
                <input
                  value={form.overdraftLimitBs}
                  onChange={set('overdraftLimitBs')}
                  inputMode="decimal"
                />
              </Field>
            </div>
          ) : (
            <>
              <div className="form">
                <Field label="serviceSID">
                  <input value={form.serviceSid} onChange={set('serviceSid')} required />
                </Field>
                <Field label="Keyword">
                  <input value={form.keyword} onChange={set('keyword')} />
                </Field>
                <Field
                  label={
                    c.hasApiKey ? 'API key (vacío = conservar la actual)' : 'API key de Dinama'
                  }
                >
                  <input
                    type="password"
                    autoComplete="new-password"
                    data-lpignore="true"
                    data-1p-ignore="true"
                    value={form.apiKey}
                    onChange={set('apiKey')}
                    placeholder={c.hasApiKey ? '••••••••' : ''}
                  />
                </Field>
              </div>
              <p className="note mono">Webhook de Dinama: {c.webhookPath}</p>
            </>
          )}
          <ErrorBox error={save.error} />
          <OkMsg show={save.isSuccess} when={save.submittedAt}>
            Cambios guardados.
          </OkMsg>
        </form>
      )}
      {(tab === 'datos' || tab === 'conexion') && (
        <ActionBar
          form="company-form"
          dirty={dirty}
          pending={save.isPending}
          onCancel={() => setForm(initial)}
        />
      )}
      {tab === 'usuarios' && (
        <>
          <UserManager
            listUrl={`/api/admin/users?companyId=${c.id}`}
            createUrl="/api/admin/users"
            createExtra={{ companyId: c.id }}
            itemUrl="/api/admin/users"
            currentUserId={me?.id}
            onChanged={() => void qc.invalidateQueries({ queryKey: ['company', id] })}
            seats={{ max: c.maxUsers, active: c.activeUsers ?? 0 }}
          />
        </>
      )}
      {tab === 'avanzado' && (
        <div className="rows">
          <div className="rrow">
            <div className="t">
              <b>Estado de la empresa</b>
              <span>
                {c.active
                  ? 'Activa: puede enviar mensajes.'
                  : 'Inactiva: no puede enviar mensajes. Su saldo y su historial se conservan.'}
              </span>
            </div>
            <Switch
              checked={c.active}
              onChange={askToggle}
              disabled={toggle.isPending}
              label={c.active ? 'Desactivar empresa' : 'Activar empresa'}
            />
          </div>
          <div className="rrow">
            <div className="t">
              <b>Borrar empresa</b>
              <span>
                Solo se puede si no tiene recargas ni movimientos. Borra también a sus usuarios.
              </span>
            </div>
            <button
              type="button"
              className="btn dng"
              disabled={remove.isPending}
              onClick={() =>
                ask({
                  message: `¿Borrar "${c.name}" y sus usuarios? Solo se puede si no tiene recargas ni movimientos.`,
                  okLabel: 'Borrar',
                  onYes: () => remove.mutate(undefined),
                })
              }
            >
              Borrar…
            </button>
          </div>
        </div>
      )}
      {dialog}
    </>
  );
}
