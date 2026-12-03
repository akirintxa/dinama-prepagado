import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { get, patch, post, type UserRow } from '../api';
import { fmtDateTime, ROLE_LABEL } from '../format';
import { ActionBar, ErrorBox, Field, OkMsg, Pill, Tabs, useAction, useConfirm } from '../ui';

interface Props {
  /** Lista de usuarios. */
  listUrl: string;
  /** Crea un usuario (POST). */
  createUrl: string;
  /** Se completa con `/:id` y `/:id/reset-link`. */
  itemUrl: string;
  /** Cuerpo extra al crear (por ejemplo, companyId). */
  createExtra?: Record<string, unknown>;
  /** Máximo de usuarios activos y los que hay, para avisar al admin. */
  seats?: { max: number; active: number };
  currentUserId?: number;
  onChanged?: () => void;
}

export function UserManager({
  listUrl,
  createUrl,
  itemUrl,
  createExtra,
  seats,
  currentUserId,
  onChanged,
}: Props) {
  const users = useQuery({ queryKey: ['users', listUrl], queryFn: () => get<UserRow[]>(listUrl) });
  const [view, setView] = useState<'lista' | 'nuevo'>('lista');
  const [form, setForm] = useState({ name: '', email: '', role: 'company_user' });
  const refresh = [['users', listUrl]];
  const done = () => onChanged?.();
  const create = useAction<void, { inviteSent: boolean }>(
    () => post(createUrl, { ...form, ...createExtra }),
    refresh,
    () => {
      setForm({ name: '', email: '', role: 'company_user' });
      setView('lista');
      done();
    },
  );
  const toggle = useAction(
    (u: UserRow) => patch(`${itemUrl}/${u.id}`, { active: !u.active }),
    refresh,
    done,
  );
  const [ask, dialog] = useConfirm();
  const link = useAction((u: UserRow) => post(`${itemUrl}/${u.id}/reset-link`), refresh);
  const rows = users.data ?? [];
  // Sin permiso (u otro error al listar) no tiene sentido mostrar pestañas ni formularios.
  if (users.error) return <ErrorBox error={users.error} />;
  return (
    <div className="stack">
      {dialog}
      {seats && (
        <p className="note">
          Usuarios activos: <b>{seats.active}</b> de {seats.max} permitidos (incluye al admin de la
          empresa).{' '}
          {seats.max >= 3
            ? 'Es el máximo que admite el portal.'
            : 'Solo el admin Dinama puede aumentar el máximo, hasta 3.'}
        </p>
      )}
      <Tabs
        value={view}
        onChange={setView}
        tabs={[
          { key: 'lista', label: 'Usuarios', count: rows.filter((u) => u.active).length },
          { key: 'nuevo', label: 'Agregar usuario' },
        ]}
      />
      <ErrorBox error={toggle.error ?? link.error} />
      {create.isSuccess &&
        (create.data?.inviteSent === false ? (
          <div className="warn-box">
            Usuario creado, pero el correo no pudo enviarse. Use "Reenviar invitación" cuando el
            servidor de correo esté disponible.
          </div>
        ) : (
          <OkMsg show when={create.submittedAt}>
            Usuario creado e invitación enviada.
          </OkMsg>
        ))}
      <OkMsg show={link.isSuccess} when={link.submittedAt}>
        Enlace enviado al correo del usuario.
      </OkMsg>
      {view === 'lista' && (
        <div className="card tw">
          <table>
            <thead>
              <tr>
                <th>Nombre</th>
                <th>Correo</th>
                <th>Rol</th>
                <th>Estado</th>
                <th>Último acceso</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((u) => (
                <tr key={u.id}>
                  <td>{u.name}</td>
                  <td>{u.email}</td>
                  <td>{ROLE_LABEL[u.role]}</td>
                  <td>
                    {!u.active ? (
                      <Pill tone="mut">Inactivo</Pill>
                    ) : u.locked ? (
                      <Pill tone="bad">Bloqueado</Pill>
                    ) : u.pendingPassword ? (
                      <Pill tone="warn">Sin clave aún</Pill>
                    ) : (
                      <Pill tone="ok">Activo</Pill>
                    )}
                  </td>
                  <td>{fmtDateTime(u.lastLoginAt)}</td>
                  <td className="actions">
                    {u.active && (
                      <button
                        className="btn sm"
                        onClick={() => link.mutate(u)}
                        disabled={link.isPending}
                      >
                        {u.pendingPassword ? 'Reenviar invitación' : 'Enviar enlace de clave'}
                      </button>
                    )}
                    {u.id !== currentUserId && (
                      <button
                        className={`btn sm ${u.active ? 'dng' : ''}`}
                        onClick={() =>
                          u.active
                            ? ask({
                                message: `¿Desactivar a ${u.name}? No podrá entrar al portal hasta que lo actives de nuevo; su historial se conserva.`,
                                okLabel: 'Desactivar',
                                onYes: () => toggle.mutate(u),
                              })
                            : toggle.mutate(u)
                        }
                        disabled={toggle.isPending}
                      >
                        {u.active ? 'Desactivar' : 'Activar'}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {users.isSuccess && rows.length === 0 && (
                <tr>
                  <td colSpan={6} className="note">
                    Sin usuarios.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {view === 'nuevo' && (
        <form
          id="user-form"
          className="card stack"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate(undefined);
          }}
        >
          <h3>Agregar usuario</h3>
          <p className="note">
            Se le envía un correo con un enlace (válido 72 horas) para que establezca su propia
            contraseña.
          </p>
          <div className="form">
            <Field label="Nombre">
              <input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                required
                minLength={2}
              />
            </Field>
            <Field label="Correo">
              <input
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                required
              />
            </Field>
            <Field label="Rol">
              <select
                value={form.role}
                onChange={(e) => setForm({ ...form, role: e.target.value })}
              >
                <option value="company_user">Usuario</option>
                <option value="company_admin">Admin de empresa</option>
              </select>
            </Field>
          </div>
          <ErrorBox error={create.error} />
        </form>
      )}
      {view === 'nuevo' && (
        <ActionBar
          form="user-form"
          okLabel="Crear usuario"
          dirty={Boolean(form.name || form.email)}
          pending={create.isPending}
          onCancel={() => setForm({ name: '', email: '', role: 'company_user' })}
        />
      )}
    </div>
  );
}
