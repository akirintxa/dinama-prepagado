import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { get, post, type Company } from '../api';
import { fmtBs } from '../format';
import { ActionBar, ErrorBox, Field, PageHead, Pill, Tabs, useAction, useTab } from '../ui';

const empty = {
  rif: '',
  name: '',
  contact: '',
  serviceSid: '',
  keyword: '',
  apiKey: '',
  maxUsers: 2,
  adminName: '',
  adminEmail: '',
};

export function AdminCompanies() {
  const nav = useNavigate();
  const [search, setSearch] = useState('');
  const [tab, setTab] = useTab(['lista', 'nueva'] as const);
  const [form, setForm] = useState(empty);
  const companies = useQuery({
    queryKey: ['companies', search],
    queryFn: () =>
      get<Company[]>(
        `/api/admin/companies${search ? `?search=${encodeURIComponent(search)}` : ''}`,
      ),
  });
  const create = useAction(
    () =>
      post<Company & { adminInviteSent?: boolean }>('/api/admin/companies', {
        rif: form.rif,
        name: form.name,
        contact: form.contact,
        serviceSid: form.serviceSid,
        keyword: form.keyword,
        maxUsers: form.maxUsers,
        ...(form.apiKey ? { apiKey: form.apiKey } : {}),
        ...(form.adminEmail ? { admin: { email: form.adminEmail, name: form.adminName } } : {}),
      }),
    [['companies']],
    (c) => nav(`/admin/empresas/${c.id}`, { state: { inviteFailed: c.adminInviteSent === false } }),
  );
  const set = (k: keyof typeof empty) => (e: { target: { value: string } }) =>
    setForm({ ...form, [k]: k === 'maxUsers' ? Number(e.target.value) : e.target.value });
  return (
    <>
      <PageHead
        title="Empresas"
        subtitle="Clientes prepago, con su serviceSid, keyword y usuarios."
      >
        {tab === 'lista' && (
          <input
            className="search"
            placeholder="Buscar por nombre, RIF o keyword"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        )}
      </PageHead>
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { key: 'lista', label: 'Empresas', count: companies.data?.length },
          { key: 'nueva', label: 'Nueva empresa' },
        ]}
      />
      {tab === 'nueva' && (
        <form
          id="company-new-form"
          className="card stack"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate(undefined);
          }}
        >
          <h2>Nueva empresa</h2>
          <div className="form">
            <Field label="RIF">
              <input value={form.rif} onChange={set('rif')} required placeholder="J-12345678-9" />
            </Field>
            <Field label="Razón social">
              <input value={form.name} onChange={set('name')} required />
            </Field>
            <Field label="Contacto">
              <input value={form.contact} onChange={set('contact')} />
            </Field>
            <Field label="serviceSID de Dinama">
              <input value={form.serviceSid} onChange={set('serviceSid')} required />
            </Field>
            <Field label="Keyword">
              <input value={form.keyword} onChange={set('keyword')} />
            </Field>
            <Field label="API key de Dinama (se guarda cifrada)">
              <input
                type="password"
                autoComplete="new-password"
                data-lpignore="true"
                data-1p-ignore="true"
                value={form.apiKey}
                onChange={set('apiKey')}
              />
            </Field>
            <Field label="Máximo de usuarios (1 a 3)">
              <select value={form.maxUsers} onChange={set('maxUsers')}>
                <option value={1}>1</option>
                <option value={2}>2</option>
                <option value={3}>3</option>
              </select>
            </Field>
          </div>
          <h3>Admin de la empresa (opcional)</h3>
          <p className="note">Recibe un correo con el enlace para establecer su contraseña.</p>
          <div className="form">
            <Field label="Nombre">
              <input
                value={form.adminName}
                onChange={set('adminName')}
                required={!!form.adminEmail}
              />
            </Field>
            <Field label="Correo">
              <input type="email" value={form.adminEmail} onChange={set('adminEmail')} />
            </Field>
          </div>
          <ErrorBox error={create.error} />
        </form>
      )}
      {tab === 'nueva' && (
        <ActionBar
          form="company-new-form"
          okLabel="Crear empresa"
          dirty={JSON.stringify(form) !== JSON.stringify(empty)}
          pending={create.isPending}
          onCancel={() => setForm(empty)}
        />
      )}
      <ErrorBox error={companies.error} />
      {tab === 'lista' && (
        <div className="card tw">
          <table>
            <thead>
              <tr>
                <th>Empresa</th>
                <th>RIF</th>
                <th>Keyword</th>
                <th>serviceSID</th>
                <th className="r">Usuarios</th>
                <th className="r">Saldo</th>
                <th>Estado</th>
              </tr>
            </thead>
            <tbody>
              {companies.data?.map((c) => (
                <tr key={c.id}>
                  <td>
                    <Link className="lnk" to={`/admin/empresas/${c.id}`}>
                      {c.name}
                    </Link>
                  </td>
                  <td className="mono">{c.rif}</td>
                  <td>{c.keyword || '—'}</td>
                  <td className="mono">{c.serviceSid}</td>
                  <td className="r num">
                    {c.activeUsers}/{c.maxUsers}
                  </td>
                  <td className="r num">{fmtBs(c.balanceBs)}</td>
                  <td>
                    {c.active ? <Pill tone="ok">Activa</Pill> : <Pill tone="mut">Inactiva</Pill>}
                  </td>
                </tr>
              ))}
              {companies.isSuccess && companies.data.length === 0 && (
                <tr>
                  <td colSpan={7} className="note">
                    No hay empresas. Cree la primera con "Nueva empresa".
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
