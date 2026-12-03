import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { get, patch, type RejectedUpload, type ReviewStatus } from '../api';
import { fmtDateTime } from '../format';
import { ErrorBox, Field, OkMsg, PageHead, Pill, useAction } from '../ui';

const STATUS_LABEL: Record<ReviewStatus, string> = {
  pending: 'Pendiente',
  contacted: 'Cliente contactado',
  false_positive: 'Falso positivo',
  confirmed: 'Confirmado',
};
const TONE: Record<ReviewStatus, 'warn' | 'ok' | 'mut' | 'bad'> = {
  pending: 'warn',
  contacted: 'mut',
  false_positive: 'ok',
  confirmed: 'bad',
};
const ORDER: ReviewStatus[] = ['pending', 'contacted', 'false_positive', 'confirmed'];

/** Archivos rechazados por contenido prohibido (RF-44, 46): Dinama los revisa y deja constancia. */
export function AdminRejected() {
  const [status, setStatus] = useState<ReviewStatus | ''>('pending');
  const [open, setOpen] = useState<number | null>(null);
  const list = useQuery({
    queryKey: ['rejected-uploads', status],
    queryFn: () =>
      get<RejectedUpload[]>(`/api/admin/rejected-uploads${status ? `?status=${status}` : ''}`),
  });
  const review = useAction(
    (v: { id: number; reviewStatus: ReviewStatus }) =>
      patch(`/api/admin/rejected-uploads/${v.id}`, { reviewStatus: v.reviewStatus }),
    [['rejected-uploads']],
  );
  const [changed, setChanged] = useState<{ file: string; status: ReviewStatus } | null>(null);

  return (
    <>
      <PageHead
        title="Archivos rechazados"
        subtitle="Archivos que no se enviaron por contener frases prohibidas. No se cobró nada. Revísalos y marca el resultado."
      />
      <section className="card stack">
        <Field label="Estado">
          <select value={status} onChange={(e) => setStatus(e.target.value as ReviewStatus | '')}>
            <option value="">Todos</option>
            {ORDER.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </Field>
        <ErrorBox error={list.error ?? review.error} />
        <OkMsg show={review.isSuccess && changed !== null} when={review.submittedAt}>
          {changed &&
            `"${changed.file}" pasó a ${STATUS_LABEL[changed.status]}.${
              status !== '' && status !== changed.status
                ? ` Ya no aparece con el filtro ${STATUS_LABEL[status]}; elige "Todos" para verlo.`
                : ''
            }`}
        </OkMsg>
        {list.data && list.data.length === 0 && (
          <p className="muted">No hay archivos rechazados con este estado.</p>
        )}
        {list.data && list.data.length > 0 && (
          <div className="tw">
            <table>
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Empresa y usuario</th>
                  <th>Archivo</th>
                  <th className="r">Filas</th>
                  <th>Estado</th>
                </tr>
              </thead>
              <tbody>
                {list.data.flatMap((r) => [
                  <tr key={r.id}>
                    <td>{fmtDateTime(r.createdAt)}</td>
                    <td>
                      {r.companyName}
                      <br />
                      <span className="muted">
                        {r.userName} · {r.userEmail}
                      </span>
                    </td>
                    <td>
                      {r.fileName}
                      {!r.mailSentAt && (
                        <>
                          {' '}
                          <Pill tone="warn">Sin aviso a soporte</Pill>
                        </>
                      )}
                    </td>
                    <td className="r">
                      <button
                        className="btn ghost"
                        onClick={() => setOpen(open === r.id ? null : r.id)}
                      >
                        {r.rows.length} {open === r.id ? '▴' : '▾'}
                      </button>
                    </td>
                    <td>
                      <Pill tone={TONE[r.reviewStatus]}>{STATUS_LABEL[r.reviewStatus]}</Pill>{' '}
                      <select
                        aria-label={`Cambiar estado de ${r.fileName}`}
                        value={r.reviewStatus}
                        disabled={review.isPending}
                        onChange={(e) => {
                          const next = e.target.value as ReviewStatus;
                          review.mutate(
                            { id: r.id, reviewStatus: next },
                            { onSuccess: () => setChanged({ file: r.fileName, status: next }) },
                          );
                        }}
                      >
                        {ORDER.map((s) => (
                          <option key={s} value={s}>
                            {STATUS_LABEL[s]}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>,
                  ...(open === r.id
                    ? [
                        <tr key={`${r.id}-rows`}>
                          <td colSpan={5}>
                            <ul>
                              {r.rows.slice(0, 50).map((h) => (
                                <li key={h.rowNumber}>
                                  Fila {h.rowNumber}: {h.phrases.join(', ')}
                                </li>
                              ))}
                            </ul>
                            {r.rows.length > 50 && (
                              <p className="muted">Se muestran las primeras 50 filas.</p>
                            )}
                          </td>
                        </tr>,
                      ]
                    : []),
                ])}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
