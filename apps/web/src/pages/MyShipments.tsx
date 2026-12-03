import { useQuery } from '@tanstack/react-query';
import { get, post, type ShipmentListRow } from '../api';
import {
  fmtBs,
  fmtDateTime,
  fmtInt,
  plural,
  SHIPMENT_STATUS_LABEL,
  SHIPMENT_STATUS_TONE,
} from '../format';
import { Link } from 'react-router-dom';
import { ErrorBox, OkMsg, PageHead, Pill, Tabs, useAction, useConfirm, useTab } from '../ui';

export function MyShipments() {
  const list = useQuery({
    queryKey: ['shipments'],
    queryFn: () => get<ShipmentListRow[]>('/api/shipments'),
    // Mientras haya envíos validándose, agendados o en marcha, se refresca solo.
    refetchInterval: (q) =>
      q.state.data?.some((s) => ['validating', 'scheduled', 'processing'].includes(s.status))
        ? 3000
        : 15000,
  });
  const cancel = useAction(
    (id: number) => post<{ refundedBs: string }>(`/api/shipments/${id}/cancel`),
    [['shipments'], ['balance']],
  );
  const discard = useAction((id: number) => post(`/api/shipments/${id}/discard`), [['shipments']]);
  const all = list.data ?? [];
  const [tab, setTab] = useTab(['todos', 'agendados', 'errores'] as const);
  const withErrors = (s: ShipmentListRow) => s.status === 'failed' || (s.delivery?.error ?? 0) > 0;
  const scheduled = all.filter((s) => s.status === 'scheduled');
  const failed = all.filter(withErrors);
  const rows = tab === 'agendados' ? scheduled : tab === 'errores' ? failed : all;
  const [ask, dialog] = useConfirm();
  return (
    <>
      <PageHead
        title="Mis envíos"
        subtitle="Estado de cada envío de su empresa: quién lo cargó, cuánto costó y cómo va la entrega."
      >
        <Link className="btn pri" to="/envios/nuevo">
          Nuevo envío
        </Link>
      </PageHead>
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { key: 'todos', label: 'Todos', count: all.length },
          { key: 'agendados', label: 'Agendados', count: scheduled.length },
          { key: 'errores', label: 'Con errores', count: failed.length },
        ]}
      />
      <ErrorBox error={list.error ?? cancel.error ?? discard.error} />
      <OkMsg show={cancel.isSuccess} when={cancel.submittedAt}>
        Envío cancelado. Se devolvió {fmtBs(cancel.data?.refundedBs)} a su saldo.
      </OkMsg>
      <section className="card">
        <div className="tw">
          <table>
            <thead>
              <tr>
                <th>Cargado</th>
                <th>Envío</th>
                <th>Estado</th>
                <th>Sale</th>
                <th className="r">Mensajes</th>
                <th className="r">Costo</th>
                <th>Entrega</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.id}>
                  <td>{fmtDateTime(s.createdAt)}</td>
                  <td>
                    <b>{s.externalRef}</b>
                    <div className="note">{s.fileName}</div>
                    <div className="note">Por {s.responsible}</div>
                  </td>
                  <td>
                    <Pill tone={SHIPMENT_STATUS_TONE[s.status]}>
                      {SHIPMENT_STATUS_LABEL[s.status]}
                    </Pill>
                    {s.errorMessage && s.status !== 'validating' && (
                      <div className="note">{s.errorMessage}</div>
                    )}
                  </td>
                  <td>{s.scheduledAt ? fmtDateTime(s.scheduledAt) : '—'}</td>
                  <td className="r num">
                    {s.billedSegments != null
                      ? fmtInt(s.billedSegments)
                      : fmtInt(s.counts.segments ?? 0)}
                  </td>
                  <td className="r num">
                    <Cost billed={s.billedBs} refunded={s.refundedBs} />
                  </td>
                  <td className="num">
                    {s.delivery ? (
                      <>
                        <div>{plural(s.delivery.confirmed, 'entregado', 'entregados')}</div>
                        <div className="note">
                          {plural(s.delivery.sent, 'enviado', 'enviados')} ·{' '}
                          {plural(s.delivery.error, 'con error', 'con error')}
                        </div>
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td>
                    {s.status === 'scheduled' && (
                      <button
                        className="btn sm dng"
                        disabled={cancel.isPending}
                        onClick={() =>
                          ask({
                            message: `¿Cancelar el envío ${s.externalRef}? Se devuelve su costo al saldo.`,
                            okLabel: 'Cancelar envío',
                            onYes: () => cancel.mutate(s.id),
                          })
                        }
                      >
                        Cancelar
                      </button>
                    )}
                    {['ready', 'failed', 'rejected'].includes(s.status) && (
                      <button
                        className="btn sm"
                        disabled={discard.isPending}
                        onClick={() =>
                          ask({
                            message: `¿Descartar el envío ${s.externalRef} (${s.fileName})? Desaparece de la lista. No se había cobrado nada.`,
                            okLabel: 'Descartar',
                            onYes: () => discard.mutate(s.id),
                          })
                        }
                      >
                        Descartar
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {list.isSuccess && rows.length === 0 && (
                <tr>
                  <td colSpan={9} className="note">
                    {tab === 'todos' ? 'Aún no ha cargado envíos.' : 'No hay envíos en esta vista.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
      {dialog}
    </>
  );
}

/** Costo del envío: si ya se devolvió todo se tacha y se rotula "Devuelto"; si fue parcial, se muestra el neto. */
function Cost({ billed, refunded }: { billed: string | null; refunded?: string }) {
  if (billed == null) return <>{fmtBs(billed)}</>;
  const b = Number(billed);
  const r = Number(refunded ?? 0);
  if (!(r > 0) || !(b > 0)) return <>{fmtBs(billed)}</>;
  if (r >= b)
    return (
      <>
        <s className="muted">{fmtBs(billed)}</s>
        <div className="note">Devuelto</div>
      </>
    );
  return (
    <>
      {fmtBs((b - r).toFixed(4))}
      <div className="note">Neto (devuelto {fmtBs(r.toFixed(4))})</div>
    </>
  );
}
