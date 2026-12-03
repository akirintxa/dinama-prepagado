import { useMutation, useQueryClient, type QueryKey } from '@tanstack/react-query';
import {
  createContext,
  useContext,
  useEffect,
  useState,
  type InputHTMLAttributes,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { useSearchParams } from 'react-router-dom';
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
  avatar,
  children,
}: {
  title: string;
  subtitle?: string;
  avatar?: string;
  children?: ReactNode;
}) {
  return (
    <div className="head">
      <div className="head-id">
        {avatar && <span className="av">{avatar}</span>}
        <div>
          <h1>{title}</h1>
          {subtitle && <p>{subtitle}</p>}
        </div>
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

/** Contenedor fijo al pie del área de trabajo donde `ActionBar` dibuja sus botones (lo provee el Shell). */
export const ActionSlot = createContext<HTMLElement | null>(null);

/**
 * Barra de acciones: Cancelar y la acción principal siempre en el mismo lugar (abajo a la derecha).
 * Sin `okDisabled`/`cancelDisabled`, ambos botones solo se activan si hay cambios sin guardar.
 * El botón principal envía el formulario `form`, o llama a `onOk` si se indica.
 */
export function ActionBar({
  form,
  okLabel = 'Guardar',
  cancelLabel = 'Cancelar',
  dirty = false,
  pending = false,
  okDisabled,
  cancelDisabled,
  onOk,
  onCancel,
  message,
}: {
  form?: string;
  okLabel?: string;
  cancelLabel?: string;
  dirty?: boolean;
  pending?: boolean;
  okDisabled?: boolean;
  cancelDisabled?: boolean;
  onOk?: () => void;
  onCancel?: () => void;
  message?: ReactNode;
}) {
  const slot = useContext(ActionSlot);
  if (!slot) return null;
  return createPortal(
    <div className="actionbar">
      <div className="in">
        <div className={`msg${dirty ? ' dirty' : ''}`} role="status">
          {dirty ? (
            <>
              <span className="dot" />
              Tienes cambios sin guardar
            </>
          ) : (
            message
          )}
        </div>
        <button
          type="button"
          className="btn"
          onClick={onCancel}
          disabled={cancelDisabled ?? (!dirty || pending)}
        >
          {cancelLabel}
        </button>
        <button
          type={onOk ? 'button' : 'submit'}
          form={onOk ? undefined : form}
          className="btn pri"
          onClick={onOk}
          disabled={okDisabled ?? (!dirty || pending)}
        >
          {okLabel}
        </button>
      </div>
    </div>,
    slot,
  );
}

/** Pestaña activa guardada en `?tab=` para que se pueda recargar o compartir el enlace. */
export function useTab<K extends string>(keys: readonly K[]): [K, (k: K) => void] {
  const [params, setParams] = useSearchParams();
  const raw = params.get('tab');
  const value = (keys.find((k) => k === raw) ?? keys[0]) as K;
  const set = (k: K) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        if (k === keys[0]) next.delete('tab');
        else next.set('tab', k);
        return next;
      },
      { replace: true },
    );
  return [value, set];
}

export function Tabs<K extends string>({
  tabs,
  value,
  onChange,
}: {
  tabs: { key: K; label: string; count?: string | number }[];
  value: K;
  onChange: (k: K) => void;
}) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button
          key={t.key}
          type="button"
          role="tab"
          aria-selected={t.key === value}
          onClick={() => onChange(t.key)}
        >
          {t.label}
          {t.count !== undefined && <span className="cnt">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** Interruptor accesible (role="switch"). */
export function Switch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className="sw"
      disabled={disabled}
      onClick={() => onChange(!checked)}
    />
  );
}

/** Iniciales para el avatar de una empresa o persona. */
export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('');

/**
 * Confirmación propia en lugar de `window.confirm`, que no aparece en algunos navegadores (p. ej. el integrado).
 * Uso: `const [ask, dialog] = useConfirm();` … `ask({ message, okLabel, onYes })` … y `{dialog}` en el JSX.
 */
export function useConfirm() {
  const [req, setReq] = useState<{
    message: string;
    okLabel: string;
    onYes: () => void;
  } | null>(null);
  const ask = (r: { message: string; okLabel?: string; onYes: () => void }) =>
    setReq({ message: r.message, okLabel: r.okLabel ?? 'Confirmar', onYes: r.onYes });
  const close = () => setReq(null);
  useEffect(() => {
    if (!req) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setReq(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [req]);
  const dialog = req
    ? createPortal(
        <div className="modal-back" onClick={close}>
          <div
            className="modal"
            role="alertdialog"
            aria-modal="true"
            aria-label="Confirmar acción"
            onClick={(e) => e.stopPropagation()}
          >
            <p>{req.message}</p>
            <div className="row">
              <button type="button" className="btn ghost" onClick={close} autoFocus>
                Cancelar
              </button>
              <button
                type="button"
                className="btn dng"
                onClick={() => {
                  const yes = req.onYes;
                  close();
                  yes();
                }}
              >
                {req.okLabel}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )
    : null;
  return [ask, dialog] as const;
}
