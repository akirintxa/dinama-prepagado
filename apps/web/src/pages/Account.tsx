import { useState } from 'react';
import { post } from '../api';
import { ErrorBox, Field, PageHead, useAction } from '../ui';

export function Account() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const change = useAction(
    () => post('/api/auth/password', { current, next }),
    [],
    () => {
      setCurrent('');
      setNext('');
    },
  );
  return (
    <>
      <PageHead
        title="Mi contraseña"
        subtitle="Al cambiarla se cierran las demás sesiones abiertas."
      />
      <form
        className="card stack"
        style={{ maxWidth: 420 }}
        onSubmit={(e) => {
          e.preventDefault();
          change.mutate(undefined);
        }}
      >
        <Field label="Contraseña actual">
          <input
            type="password"
            autoComplete="current-password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            required
          />
        </Field>
        <Field label="Contraseña nueva (mínimo 10, con letras y números)">
          <input
            type="password"
            autoComplete="new-password"
            value={next}
            onChange={(e) => setNext(e.target.value)}
            required
          />
        </Field>
        <ErrorBox error={change.error} />
        {change.isSuccess && <div className="okmsg">Contraseña actualizada.</div>}
        <button className="btn pri" disabled={change.isPending}>
          Cambiar contraseña
        </button>
      </form>
    </>
  );
}
