import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { del, get, patch, type Balance, type Company } from '../api';
import { decInput, decText, fmtBs, fmtDate, fmtInt, fmtUnit } from '../format';
import { useMe } from '../auth';
import { ErrorBox, Field, OkMsg, PageHead, Pill, useAction } from '../ui';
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
  const [form, setForm] = useState({
    name: '',
    contact: '',
    serviceSid: '',
    keyword: '',
    apiKey: '',
    maxUsers: 2,
    overdraftLimitBs: '0',
  });
  useEffect(() => {
    if (c)
      setForm({
        name: c.name,
        contact: c.contact,
        serviceSid: c.serviceSid,
        keyword: c.keyword,
        apiKey: '',
        maxUsers: c.maxUsers,
        overdraftLimitBs: decInput(c.overdraftLimitBs),
      });
  }, [c]);
  const save = useAction(() => {
    const { apiKey, ...rest } = form;
    return patch(`/api/admin/companies/${id}`, {
      ...rest,
      overdraftLimitBs: decText(rest.overdraftLimitBs),
      ...(apiKey ? { apiKey } : {}),
    });
  }, [['company', id], ['companies']]);
  const toggle = useAction(
    () => patch(`/api/admin/companies/${id}`, { active: !c?.active }),
    [['company', id], ['companies']],
  );
  const nav = useNavigate();
  const remove = useAction(
    () => del(`/api/admin/companies/${id}`),
    [['companies']],
    () => nav('/admin/empresas'),
  );
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm({ ...form, [k]: k === 'maxUsers' ? Number(e.target.value) : e.target.value });
  if (!c) return <ErrorBox error={detail.error} />;
  return (
    <>
      <Link className="lnk" to="/admin/empresas">
        ← Empresas
      </Link>
      <PageHead title={c.name} subtitle={`${c.rif} · keyword ${c.keyword || '—'}`}>
        {c.active ? <Pill tone="ok">Activa</Pill> : <Pill tone="mut">Inactiva</Pill>}
        <button
          className={`btn ${c.active ? 'dng' : ''}`}
          onClick={() => toggle.mutate(undefined)}
          disabled={toggle.isPending}
        >
          {c.active ? 'Desactivar (no podrá enviar)' : 'Activar'}
        </button>
        <button
          className="btn dng"
          disabled={remove.isPending}
          onClick={() => {
            if (
              window.confirm(
                `¿Borrar "${c.name}" y sus usuarios? Solo se puede si no tiene recargas ni movimientos.`,
              )
            )
              remove.mutate(undefined);
          }}
        >
          Borrar
        </button>
      </PageHead>
      {inviteFailed && (
        <div className="warn-box" style={{ marginBottom: 14 }}>
          La empresa se creó, pero el correo de invitación al admin no pudo enviarse. Use "Reenviar
          invitación" en la lista de usuarios.
        </div>
      )}
      <ErrorBox error={toggle.error ?? remove.error} />
      <div className="grid g4" style={{ marginBottom: 14 }}>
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
      <div className="grid g2">
        <form
          className="card stack"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(undefined);
          }}
        >
          <h2>Datos de la empresa</h2>
          <div className="form">
            <Field label="Razón social">
              <input value={form.name} onChange={set('name')} required />
            </Field>
            <Field label="Contacto">
              <input value={form.contact} onChange={set('contact')} />
            </Field>
            <Field label="serviceSID">
              <input value={form.serviceSid} onChange={set('serviceSid')} required />
            </Field>
            <Field label="Keyword">
              <input value={form.keyword} onChange={set('keyword')} />
            </Field>
            <Field
              label={c.hasApiKey ? 'API key (vacío = conservar la actual)' : 'API key de Dinama'}
            >
              <input
                type="password"
                autoComplete="off"
                value={form.apiKey}
                onChange={set('apiKey')}
                placeholder={c.hasApiKey ? '••••••••' : ''}
              />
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
          <p className="note mono">Webhook de Dinama: {c.webhookPath}</p>
          <ErrorBox error={save.error} />
          <OkMsg show={save.isSuccess} when={save.submittedAt}>
            Cambios guardados.
          </OkMsg>
          <div>
            <button className="btn pri" disabled={save.isPending}>
              Guardar
            </button>
          </div>
        </form>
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
      </div>
      <section className="card" style={{ marginTop: 14 }}>
        <h2>Usuarios</h2>
        <UserManager
          listUrl={`/api/admin/users?companyId=${c.id}`}
          createUrl="/api/admin/users"
          createExtra={{ companyId: c.id }}
          itemUrl="/api/admin/users"
          currentUserId={me?.id}
          onChanged={() => void qc.invalidateQueries({ queryKey: ['company', id] })}
          seats={{ max: c.maxUsers, active: c.activeUsers ?? 0 }}
        />
      </section>
    </>
  );
}
