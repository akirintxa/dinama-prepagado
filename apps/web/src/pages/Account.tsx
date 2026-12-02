import { useState } from 'react';
import { post } from '../api';
import { ActionBar, ErrorBox, Field, OkMsg, PageHead, PasswordInput, useAction } from '../ui';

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
        id="password-form"
        className="card stack"
        style={{ maxWidth: 420 }}
        onSubmit={(e) => {
          e.preventDefault();
          change.mutate(undefined);
        }}
      >
        <Field label="Contraseña actual">
          <PasswordInput
            autoComplete="current-password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            required
          />
        </Field>
        <Field label="Contraseña nueva (mínimo 10, con letras y números)">
          <PasswordInput
            autoComplete="new-password"
            value={next}
            onChange={(e) => setNext(e.target.value)}
            required
          />
        </Field>
        <ErrorBox error={change.error} />
        <OkMsg show={change.isSuccess} when={change.submittedAt}>
          Contraseña actualizada.
        </OkMsg>
      </form>
      <ActionBar
        form="password-form"
        okLabel="Cambiar contraseña"
        dirty={Boolean(current || next)}
        pending={change.isPending}
        onCancel={() => {
          setCurrent('');
          setNext('');
        }}
      />
    </>
  );
}
