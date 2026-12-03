import { useState } from 'react';
import { Navigate, NavLink, Outlet, Route, Routes } from 'react-router-dom';
import type { Me } from './api';
import { useLogout, useMe } from './auth';
import { ROLE_LABEL } from './format';
import { ActionSlot } from './ui';
import { AdminBlacklist } from './pages/AdminBlacklist';
import { AdminCatalog } from './pages/AdminCatalog';
import { AdminForbidden } from './pages/AdminForbidden';
import { AdminRejected } from './pages/AdminRejected';
import { AdminCompanies } from './pages/AdminCompanies';
import { AdminCompanyDetail } from './pages/AdminCompanyDetail';
import { AdminRecharges } from './pages/AdminRecharges';
import { Account } from './pages/Account';
import { ClientHome } from './pages/ClientHome';
import { ClientUsers } from './pages/ClientUsers';
import { MyShipments } from './pages/MyShipments';
import { NewShipment } from './pages/NewShipment';
import { Forgot, Login, Reset } from './pages/AuthPages';

function Shell({ me }: { me: Me }) {
  const logout = useLogout();
  const admin = me.role === 'dinama_admin';
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  return (
    <div className="app">
      <aside className="side">
        <div className="logo">
          <img alt="Dinama" src="/logo-dinama.png" />
        </div>
        <nav className="nav">
          {admin ? (
            <>
              <div className="grp">Admin Dinama</div>
              <NavLink to="/admin/empresas">Empresas y usuarios</NavLink>
              <NavLink to="/admin/recargas">Recargas</NavLink>
              <NavLink to="/admin/catalogo">Tasa BCV, tarifas y productos</NavLink>
              <div className="grp">Próximamente</div>
              <div className="soon">Tráfico y mensajes</div>
              <NavLink to="/admin/contenido-prohibido">Contenido prohibido</NavLink>
              <NavLink to="/admin/rechazados">Archivos rechazados</NavLink>
              <NavLink to="/admin/lista-negra">Lista negra</NavLink>
            </>
          ) : (
            <>
              <div className="grp">{me.company?.name ?? 'Mi empresa'}</div>
              <NavLink to="/inicio">Inicio y saldo</NavLink>
              <NavLink to="/envios/nuevo">Nuevo envío</NavLink>
              <NavLink to="/envios" end>
                Mis envíos
              </NavLink>
              {me.role === 'company_admin' && <NavLink to="/usuarios">Usuarios</NavLink>}
              <div className="grp">Próximamente</div>
              <div className="soon">Listas de distribución</div>
            </>
          )}
          <div className="grp">Mi cuenta</div>
          <NavLink to="/cuenta">Contraseña</NavLink>
        </nav>
        <div className="who">
          <b>{me.name}</b>
          <span>{ROLE_LABEL[me.role]}</span>
          <span>{me.email}</span>
          <button className="logout" onClick={() => void logout()}>
            Cerrar sesión
          </button>
        </div>
      </aside>
      <ActionSlot.Provider value={slot}>
        <main className="main">
          {me.warnRealDinama && (
            <div className="env-band" role="alert">
              Estás conectado a Dinama REAL: los envíos llegan a teléfonos reales y se cobran.
            </div>
          )}
          <div className="content">
            <Outlet />
          </div>
          <div className="actionbar-slot" ref={setSlot} />
        </main>
      </ActionSlot.Provider>
    </div>
  );
}

function Protected() {
  const { data: me, isLoading } = useMe();
  if (isLoading) return <div className="auth">Cargando…</div>;
  if (!me) return <Navigate to="/login" replace />;
  return <Shell me={me} />;
}

function Home() {
  const { data: me } = useMe();
  if (!me) return null;
  return <Navigate to={me.role === 'dinama_admin' ? '/admin/empresas' : '/inicio'} replace />;
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/forgot" element={<Forgot />} />
      <Route path="/reset" element={<Reset />} />
      <Route element={<Protected />}>
        <Route index element={<Home />} />
        <Route path="/admin/empresas" element={<AdminCompanies />} />
        <Route path="/admin/empresas/:id" element={<AdminCompanyDetail />} />
        <Route path="/admin/recargas" element={<AdminRecharges />} />
        <Route path="/admin/catalogo" element={<AdminCatalog />} />
        <Route path="/admin/lista-negra" element={<AdminBlacklist />} />
        <Route path="/admin/contenido-prohibido" element={<AdminForbidden />} />
        <Route path="/admin/rechazados" element={<AdminRejected />} />
        <Route path="/inicio" element={<ClientHome />} />
        <Route path="/usuarios" element={<ClientUsers />} />
        <Route path="/envios/nuevo" element={<NewShipment />} />
        <Route path="/envios" element={<MyShipments />} />
        <Route path="/cuenta" element={<Account />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
