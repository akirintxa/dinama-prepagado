import { useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { post } from '../api';
import { ErrorBox, Field, useAction } from '../ui';

function AuthCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="auth">
      <div className="card">
        <div className="logo">
          <img alt="Dinama" src="/logo-dinama.png" />
        </div>
        <h1>{title}</h1>
        {children}
      </div>
    </div>
  );
}

export function Login() {
  const qc = useQueryClient();
  const nav = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const login = useAction(
    () => post('/api/auth/login', { email, password }),
    [],
    async () => {
      // Se descarta la sesión en caché (nula) para que la pantalla protegida la consulte de nuevo.
      qc.removeQueries({ queryKey: ['me'] });
      nav('/');
    },
  );
  const submit = (e: FormEvent) => {
    e.preventDefault();
    login.mutate(undefined);
  };
  return (
    <AuthCard title="Portal prepago de SMS">
      <form className="stack" onSubmit={submit}>
        <Field label="Correo">
          <input
            type="email"
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            autoFocus
          />
        </Field>
        <Field label="Contraseña">
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </Field>
        <ErrorBox error={login.error} />
        <button className="btn pri" disabled={login.isPending}>
          Entrar
        </button>
        <Link className="lnk" to="/forgot">
          Olvidé mi contraseña
        </Link>
      </form>
    </AuthCard>
  );
}

export function Forgot() {
  const [email, setEmail] = useState('');
  const forgot = useAction(() => post('/api/auth/forgot', { email }));
  return (
    <AuthCard title="Recuperar acceso">
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          forgot.mutate(undefined);
        }}
      >
        <p className="note">
          Le enviaremos un enlace de un solo uso, válido por 1 hora, para establecer una contraseña
          nueva.
        </p>
        <Field label="Correo">
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            autoFocus
          />
        </Field>
        <ErrorBox error={forgot.error} />
        {forgot.isSuccess && (
          <div className="okmsg">
            Si el correo está registrado, recibirá el enlace en unos minutos.
          </div>
        )}
        <button className="btn pri" disabled={forgot.isPending}>
          Enviar enlace
        </button>
        <Link className="lnk" to="/login">
          Volver a entrar
        </Link>
      </form>
    </AuthCard>
  );
}

export function Reset() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [mismatch, setMismatch] = useState(false);
  const reset = useAction(() => post('/api/auth/reset', { token, password }));
  return (
    <AuthCard title="Establecer contraseña">
      {reset.isSuccess ? (
        <div className="stack">
          <div className="okmsg">Contraseña guardada. Ya puede entrar.</div>
          <Link
            className="btn pri"
            to="/login"
            style={{ textAlign: 'center', textDecoration: 'none' }}
          >
            Ir a entrar
          </Link>
        </div>
      ) : (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            setMismatch(password !== again);
            if (password === again) reset.mutate(undefined);
          }}
        >
          <p className="note">
            Mínimo 10 caracteres, con letras y números. Al guardarla se cierran sus otras sesiones y
            se desbloquea la cuenta.
          </p>
          <Field label="Contraseña nueva">
            <input
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </Field>
          <Field label="Repita la contraseña">
            <input
              type="password"
              autoComplete="new-password"
              value={again}
              onChange={(e) => setAgain(e.target.value)}
              required
            />
          </Field>
          {mismatch && <div className="err">Las contraseñas no coinciden</div>}
          <ErrorBox error={reset.error} />
          <button className="btn pri" disabled={reset.isPending || !token}>
            Guardar contraseña
          </button>
        </form>
      )}
    </AuthCard>
  );
}
