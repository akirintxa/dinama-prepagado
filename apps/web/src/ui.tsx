import { useMutation, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { useEffect, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { ApiError } from './api';

export const errorText = (err: unknown) =>
  err instanceof ApiError ? err.message : err instanceof Error ? err.message : 'Error inesperado';

export function ErrorBox({ error }: { error: unknown }) {
  const [hidden, setHidden] = useState(false);
  // Cada error nuevo vuelve a mostrarse aunque el anterior se haya cerrado.
  useEffect(() => setHidden(false), [error]);
  return error && !hidden ? (
    <div className="err err-row" role="alert">
      <span>{errorText(error)}</span>
      <button
        type="button"
        className="err-close"
        aria-label="Cerrar mensaje"
        onClick={() => setHidden(true)}
      >
        ×
      </button>
    </div>
  ) : null;
}

/** Mensaje de éxito: se cierra con la ×, o solo a los 5 segundos. `when` cambia con cada éxito nuevo. */
export function OkMsg({
  show,
  when,
  children,
}: {
  show: boolean;
  when?: unknown;
  children: ReactNode;
}) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!show) {
      setVisible(false);
      return;
    }
    setVisible(true);
    const t = setTimeout(() => setVisible(false), 5000);
    return () => clearTimeout(t);
  }, [show, when]);
  return visible ? (
    <div className="okmsg err-row" role="status">
      <span>{children}</span>
      <button
        type="button"
        className="err-close"
        aria-label="Cerrar mensaje"
        onClick={() => setVisible(false)}
      >
        ×
      </button>
    </div>
  ) : null;
}

export function Pill({
  tone,
  children,
}: {
  tone: 'ok' | 'bad' | 'warn' | 'info' | 'mut';
  children: ReactNode;
}) {
  return <span className={`pill p-${tone}`}>{children}</span>;
}

export function PageHead({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children?: ReactNode;
}) {
  return (
    <div className="head">
      <div>
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {children && <div className="row">{children}</div>}
    </div>
  );
}

/** Campo de contraseña con botón para ver u ocultar los caracteres. */
export function PasswordInput(props: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  const [shown, setShown] = useState(false);
  return (
    <span className="pw">
      <input {...props} type={shown ? 'text' : 'password'} />
      <button
        type="button"
        className="pw-toggle"
        aria-pressed={shown}
        onClick={() => setShown(!shown)}
      >
        {shown ? 'Ocultar' : 'Ver'}
      </button>
    </span>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label>
      {label}
      {children}
    </label>
  );
}

/** Mutación con mensaje de éxito/error y refresco de las consultas indicadas. */
export function useAction<TVars, TOut = unknown>(
  fn: (vars: TVars) => Promise<TOut>,
  invalidate: QueryKey[] = [],
  onDone?: (out: TOut) => void,
) {
  const qc = useQueryClient();
  const [done, setDone] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: fn,
    onSuccess: async (out) => {
      await Promise.all(invalidate.map((queryKey) => qc.invalidateQueries({ queryKey })));
      onDone?.(out);
    },
  });
  return { ...m, done, setDone };
}
