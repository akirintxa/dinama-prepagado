import { useQuery } from '@tanstack/react-query';
import { get, type Balance, type RechargeRow } from '../api';
import { fmtBs, fmtDate, fmtInt, fmtUnit } from '../format';
import { useMe } from '../auth';
import { ErrorBox, PageHead, Pill, Tabs, useTab } from '../ui';

export function ClientHome() {
  const { data: me } = useMe();
  const balance = useQuery({ queryKey: ['balance'], queryFn: () => get<Balance>('/api/balance') });
  const recharges = useQuery({
    queryKey: ['recharges'],
    queryFn: () => get<RechargeRow[]>('/api/recharges'),
  });
  const b = balance.data;
  const [tab, setTab] = useTab(['resumen', 'recargas'] as const);
  return (
    <>
      <PageHead
        title="Inicio"
        subtitle={me?.company ? `Saldo prepagado de ${me.company.name}` : undefined}
      >
        {me?.company && !me.company.active && (
          <Pill tone="bad">Empresa inactiva: no puede enviar</Pill>
        )}
      </PageHead>
      <ErrorBox error={balance.error ?? recharges.error} />
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { key: 'resumen', label: 'Resumen' },
          { key: 'recargas', label: 'Historial de recargas', count: recharges.data?.length },
        ]}
      />
      {tab === 'resumen' && (
        <>
          <div className="grid g4" style={{ marginBottom: 18 }}>
            <div className="card kpi hero">
              <div className="l">Saldo disponible</div>
              <div className="v num">{fmtBs(b?.availableBs)}</div>
              <div className="s">≈ {b ? fmtInt(b.availableSms) : '—'} SMS estimados</div>
            </div>
            <div className="card kpi">
              <div className="l">Total recargado</div>
              <div className="v num">{fmtBs(b?.rechargedBs)}</div>
            </div>
            <div className="card kpi">
              <div className="l">Consumido</div>
              <div className="v num">{fmtBs(b?.consumedBs)}</div>
            </div>
            <div className="card kpi">
              <div className="l">Reservado en agendados</div>
              <div className="v num">{fmtBs(b?.reservedBs)}</div>
              <div className="s">Ya descontado del disponible</div>
            </div>
          </div>
          <section className="card">
            <h2>Lotes con saldo</h2>
            <p className="note">
              Cada recarga es un lote con su precio por SMS. Se consumen del más antiguo al más
              nuevo. Los SMS son una estimación: saldo en Bs entre el precio de cada lote.
            </p>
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
                  {b?.lots.map((l) => (
                    <tr key={l.id}>
                      <td>{l.productName}</td>
                      <td>{fmtDate(l.createdAt)}</td>
                      <td className="r num">{fmtUnit(l.unitPriceBs)}</td>
                      <td className="r num">{fmtBs(l.balanceBs)}</td>
                    </tr>
                  ))}
                  {b && b.lots.length === 0 && (
                    <tr>
                      <td colSpan={4} className="note">
                        Aún no tiene recargas.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
      {tab === 'recargas' && (
        <section className="card">
          <div className="tw">
            <table>
              <thead>
                <tr>
                  <th>Pago</th>
                  <th>Bolsa</th>
                  <th>Referencia</th>
                  <th className="r">Bs</th>
                </tr>
              </thead>
              <tbody>
                {recharges.data?.map((r) => (
                  <tr key={r.id}>
                    <td>{fmtDate(r.paymentDate)}</td>
                    <td>{r.productName}</td>
                    <td className="mono">{r.paymentRef}</td>
                    <td className="r num">{fmtBs(r.amountBs)}</td>
                  </tr>
                ))}
                {recharges.data?.length === 0 && (
                  <tr>
                    <td colSpan={4} className="note">
                      Sin recargas registradas.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
