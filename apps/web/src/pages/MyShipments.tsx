import { useQuery } from '@tanstack/react-query';
import { get, post, type ShipmentListRow } from '../api';
import { fmtBs, fmtDateTime, fmtInt, SHIPMENT_STATUS_LABEL, SHIPMENT_STATUS_TONE } from '../format';
import { ErrorBox, OkMsg, PageHead, Pill, useAction } from '../ui';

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
  return (
    <>
      <PageHead
        title="Mis envíos"
        subtitle="Estado de cada envío de su empresa: quién lo cargó, cuánto costó y cómo va la entrega."
      />
      <ErrorBox error={list.error ?? cancel.error} />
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
                <th>Responsable</th>
                <th>Estado</th>
                <th>Sale</th>
                <th className="r">Mensajes</th>
                <th className="r">Costo</th>
                <th>Entrega</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.data?.map((s) => (
                <tr key={s.id}>
                  <td>{fmtDateTime(s.createdAt)}</td>
                  <td>
                    <b>{s.externalRef}</b>
                    <div className="note">{s.fileName}</div>
                  </td>
                  <td>{s.responsible}</td>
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
                  <td className="r num">{fmtBs(s.billedBs)}</td>
                  <td className="num">
                    {s.delivery
                      ? `${fmtInt(s.delivery.confirmed)} entregados · ${fmtInt(s.delivery.sent)} enviados · ${fmtInt(s.delivery.error)} con error`
                      : '—'}
                  </td>
                  <td>
                    {s.status === 'scheduled' && (
                      <button
                        className="btn sm dng"
                        disabled={cancel.isPending}
                        onClick={() => {
                          if (
                            window.confirm(
                              `¿Cancelar el envío ${s.externalRef}? Se devuelve su costo al saldo.`,
                            )
                          )
                            cancel.mutate(s.id);
                        }}
                      >
                        Cancelar
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {list.isSuccess && list.data.length === 0 && (
                <tr>
                  <td colSpan={9} className="note">
                    Aún no ha cargado envíos.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
