import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { get, patch, post, type ForbiddenPhrase } from '../api';
import { fmtDateTime } from '../format';
import { ActionBar, ErrorBox, Field, OkMsg, PageHead, Pill, Switch, useAction } from '../ui';

/** Frases prohibidas (RF-43): un archivo de envío que contenga alguna se rechaza completo. */
export function AdminForbidden() {
  const [phrase, setPhrase] = useState('');
  const [search, setSearch] = useState('');
  const list = useQuery({
    queryKey: ['forbidden-phrases'],
    queryFn: () => get<ForbiddenPhrase[]>('/api/admin/forbidden-phrases'),
  });
  const refresh = [['forbidden-phrases']];
  const add = useAction(
    () => post('/api/admin/forbidden-phrases', { phrase: phrase.trim() }),
    refresh,
    () => setPhrase(''),
  );
  const toggle = useAction(
    (v: { id: number; active: boolean }) =>
      patch(`/api/admin/forbidden-phrases/${v.id}`, { active: v.active }),
    refresh,
  );
  const q = search.trim().toLowerCase();
  const rows = (list.data ?? []).filter((r) => q === '' || r.phrase.toLowerCase().includes(q));
  const activeCount = (list.data ?? []).filter((r) => r.active).length;

  return (
    <>
      <PageHead
        title="Contenido prohibido"
        subtitle="Si un archivo de envío contiene alguna de estas frases, se rechaza completo. Se comparan sin importar mayúsculas, tildes ni signos."
      />
      <section className="card stack">
        <h2>Agregar una frase</h2>
        <form
          id="forbidden-add"
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            add.mutate(undefined);
          }}
        >
          <div className="form">
            <Field label="Frase o palabra">
              <input
                value={phrase}
                maxLength={200}
                onChange={(e) => setPhrase(e.target.value)}
                required
              />
            </Field>
          </div>
          <ErrorBox error={add.error} />
          <OkMsg show={add.isSuccess} when={add.submittedAt}>
            Frase agregada.
          </OkMsg>
        </form>
        <ActionBar
          form="forbidden-add"
          okLabel="Agregar frase"
          dirty={Boolean(phrase)}
          pending={add.isPending}
          okDisabled={phrase.trim().length < 2}
          onCancel={() => setPhrase('')}
        />
      </section>
      <section className="card stack">
        <h2>
          Frases <span className="muted">({activeCount} activas)</span>
        </h2>
        <Field label="Buscar">
          <input value={search} onChange={(e) => setSearch(e.target.value)} />
        </Field>
        <ErrorBox error={list.error ?? toggle.error} />
        {list.data && rows.length === 0 && <p className="muted">No hay frases para mostrar.</p>}
        {rows.length > 0 && (
          <div className="tw">
            <table>
              <thead>
                <tr>
                  <th>Frase</th>
                  <th>Agregada</th>
                  <th>Estado</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>{r.phrase}</td>
                    <td>{fmtDateTime(r.createdAt)}</td>
                    <td>
                      <span className="status">
                        {r.active ? (
                          <Pill tone="ok">Activa</Pill>
                        ) : (
                          <Pill tone="mut">Desactivada</Pill>
                        )}
                        <Switch
                          checked={r.active}
                          disabled={toggle.isPending}
                          onChange={(active) => toggle.mutate({ id: r.id, active })}
                          label={r.active ? `Desactivar "${r.phrase}"` : `Activar "${r.phrase}"`}
                        />
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
