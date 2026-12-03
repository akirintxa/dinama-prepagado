import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  get,
  post,
  upload,
  type Balance,
  type RejectedSummary,
  type Shipment,
  type ShipmentSummary,
} from '../api';
import { useMe } from '../auth';
import {
  fmtBs,
  fmtDateTime,
  fmtInt,
  INVALID_REASON_LABEL,
  OPERATOR_LABEL,
  plural,
} from '../format';
import { ActionBar, ErrorBox, Field, OkMsg, PageHead, Pill, useAction } from '../ui';

export function NewShipment() {
  const { data: me } = useMe();
  const inactive = me?.company ? !me.company.active : false;
  const [file, setFile] = useState<File | null>(null);
  const [ref, setRef] = useState('');
  const [category, setCategory] = useState('');
  const [shipmentId, setShipmentId] = useState<number | null>(null);

  const send = useAction(
    () => upload<Shipment>('/api/shipments', file!, { externalRef: ref.trim(), category }),
    [],
    (s) => setShipmentId(s.id),
  );

  // Mientras se valida, se consulta cada segundo hasta que termine.
  const shipment = useQuery({
    queryKey: ['shipment', shipmentId],
    enabled: shipmentId !== null,
    queryFn: () => get<Shipment>(`/api/shipments/${shipmentId}`),
    refetchInterval: (q) => (q.state.data?.status === 'validating' ? 1000 : false),
  });
  const s = shipment.data;

  const confirmedStatuses = ['scheduled', 'processing', 'sent'];
  const reset = () => {
    setShipmentId(null);
    setFile(null);
    setRef('');
    send.reset();
  };

  return (
    <>
      <PageHead
        title="Nuevo envío"
        subtitle="Suba la plantilla de Dinama (.xlsx). Primero se revisa y se muestra el costo; no se cobra hasta que confirme."
      >
        {inactive && <Pill tone="bad">Empresa inactiva: no puede enviar</Pill>}
      </PageHead>

      <div className="steps" aria-label="Pasos del envío">
        {['Cargar archivo', 'Revisar y confirmar', 'Listo'].map((label, i) => {
          const current =
            shipmentId === null ? 0 : s && confirmedStatuses.includes(s.status) ? 2 : 1;
          return (
            <span
              key={label}
              className={`step${i === current ? ' on' : i < current ? ' done' : ''}`}
            >
              <i>{i < current ? '✓' : i + 1}</i>
              {label}
            </span>
          );
        })}
      </div>

      {shipmentId === null && (
        <form
          id="upload-form"
          className="card stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (file) send.mutate(undefined);
          }}
        >
          <h2>1. Cargar el archivo</h2>
          <div className="form">
            <Field label="Archivo Excel (.xlsx)">
              <input
                type="file"
                accept=".xlsx"
                required
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
            </Field>
            <Field label="Identificador del envío (opcional)">
              <input value={ref} onChange={(e) => setRef(e.target.value)} maxLength={120} />
            </Field>
            <Field label="Categoría (opcional)">
              <input
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                maxLength={80}
              />
            </Field>
          </div>
          <ErrorBox error={send.error} />
        </form>
      )}
      {shipmentId === null && (
        <ActionBar
          form="upload-form"
          okLabel={send.isPending ? 'Subiendo…' : 'Revisar archivo'}
          cancelLabel="Limpiar"
          okDisabled={!file || send.isPending || inactive}
          cancelDisabled={!file && !ref && !category}
          onCancel={reset}
        />
      )}

      {shipmentId !== null && (
        <>
          <ErrorBox error={shipment.error} />
          {(!s || s.status === 'validating') && (
            <div className="card">
              <b>Revisando el archivo…</b>
              <p className="note">
                Validamos teléfonos, mensajes y contenido. Puede tardar unos segundos.
              </p>
            </div>
          )}
          {s?.status === 'failed' && (
            <div className="card stack">
              <div className="err">{s.errorMessage ?? 'No se pudo procesar el archivo.'}</div>
              <div>
                <button className="btn" onClick={reset}>
                  Subir otro archivo
                </button>
              </div>
            </div>
          )}
          {s?.status === 'rejected' && <Rejected s={s} onReset={reset} />}
          {s?.status === 'ready' && (
            <Review
              s={s}
              summary={s.summary as ShipmentSummary}
              inactive={inactive}
              onReset={reset}
            />
          )}
          {s && ['scheduled', 'processing', 'sent'].includes(s.status) && (
            <div className="card stack">
              <b>Envío confirmado</b>
              <span>
                {confirmedText(s)} Puede seguirlo en{' '}
                <Link className="lnk" to="/envios">
                  Mis envíos
                </Link>
                .
              </span>
              <div>
                <button className="btn" onClick={reset}>
                  Hacer otro envío
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </>
  );
}

function Rejected({ s, onReset }: { s: Shipment; onReset: () => void }) {
  const r = s.summary as RejectedSummary | null;
  return (
    <div className="card stack">
      <div className="err">
        El archivo contiene contenido no permitido y no se puede enviar. No se cobró nada. Nuestro
        equipo de soporte fue avisado y lo revisará.
      </div>
      {r && (
        <>
          <p className="note">Filas con frases no permitidas ({fmtInt(r.totalHits)}):</p>
          <div className="tw">
            <table>
              <thead>
                <tr>
                  <th>Fila</th>
                  <th>Frases</th>
                </tr>
              </thead>
              <tbody>
                {r.hits.slice(0, 50).map((h) => (
                  <tr key={h.rowNumber}>
                    <td>{h.rowNumber}</td>
                    <td>{h.phrases.join(', ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <div>
        <button className="btn" onClick={onReset}>
          Subir otro archivo
        </button>
      </div>
    </div>
  );
}

function Review({
  s,
  summary: sum,
  inactive,
  onReset,
}: {
  s: Shipment;
  summary: ShipmentSummary;
  inactive: boolean;
  onReset: () => void;
}) {
  const { data: me } = useMe();
  const [includeDup, setIncludeDup] = useState(false);
  const [accept, setAccept] = useState(false);
  const [acceptReal, setAcceptReal] = useState(false);
  const [later, setLater] = useState(false);
  const [when, setWhen] = useState('');
  const balance = useQuery({ queryKey: ['balance'], queryFn: () => get<Balance>('/api/balance') });

  const confirm = useAction(
    () =>
      post<{ totalBs: string }>(`/api/shipments/${s.id}/confirm`, {
        includeDuplicates: includeDup,
        acceptSegments: accept,
        ...(later && when ? { scheduledAt: when } : {}),
      }),
    [['shipment', s.id], ['shipments'], ['balance']],
  );
  // Con los duplicados incluidos, el costo, el saldo y la suficiencia se leen de su propio cálculo (QA-003).
  const cost = includeDup && sum.withDuplicates ? sum.withDuplicates : sum;
  const needsAccept = sum.requiresSegmentAcceptance;
  const canConfirm =
    !inactive &&
    sum.valid + (includeDup ? sum.duplicates : 0) > 0 &&
    (!needsAccept || accept) &&
    (!me?.warnRealDinama || acceptReal) &&
    (!later || when !== '') &&
    cost.sufficient;
  // Qué falta para habilitar el botón, para decírselo al usuario en la barra de acciones.
  const missing = inactive
    ? 'La empresa está inactiva y no puede enviar.'
    : sum.valid + (includeDup ? sum.duplicates : 0) === 0
      ? 'No hay mensajes válidos para enviar.'
      : needsAccept && !accept
        ? 'Para confirmar, marca la casilla de aceptación del cobro por segmentos.'
        : me?.warnRealDinama && !acceptReal
          ? 'Marca la casilla de que se enviará a números reales.'
          : later && when === ''
            ? 'Elige la fecha y la hora para agendar.'
            : !cost.sufficient
              ? 'El saldo no alcanza para este envío.'
              : undefined;

  return (
    <div className="stack">
      <section className="card stack">
        <h2>2. Revisar y confirmar</h2>
        <div className="grid g4">
          <div className="card kpi">
            <div className="l">Mensajes válidos</div>
            <div className="v num">{fmtInt(sum.valid)}</div>
            <div className="s">{plural(sum.totalSegments, 'segmento', 'segmentos')}</div>
          </div>
          <div className="card kpi">
            <div className="l">Inválidos</div>
            <div className="v num">{fmtInt(sum.invalid)}</div>
          </div>
          <div className="card kpi">
            <div className="l">Duplicados</div>
            <div className="v num">{fmtInt(sum.duplicates)}</div>
            <div className="s">Excluidos por defecto</div>
          </div>
          <div className="card kpi">
            <div className="l">En lista negra</div>
            <div className="v num">{fmtInt(sum.blacklisted)}</div>
            <div className="s">No recibirán el mensaje</div>
          </div>
        </div>
        <div className="grid g2">
          <div className="card kpi hero">
            <div className="l">Costo del envío</div>
            <div className="v num">{fmtBs(cost.costBs)}</div>
            <div className="s">Saldo después: {fmtBs(cost.balanceAfterBs)}</div>
          </div>
          <div className="card kpi">
            <div className="l">Saldo disponible hoy</div>
            <div className="v num">{fmtBs(balance.data?.availableBs ?? sum.availableBs)}</div>
          </div>
        </div>
        {!cost.sufficient && (
          <div className="err">
            {cost.shortfallBs ? (
              <>
                El saldo no alcanza para este envío: faltan {fmtBs(cost.shortfallBs)} (≈{' '}
                {plural(cost.shortfallSegments, 'segmento', 'segmentos')}).
              </>
            ) : (
              <>Tu empresa todavía no tiene saldo para este envío (aún no hay recargas).</>
            )}{' '}
            Pida una recarga a Dinama y suba el archivo de nuevo.
          </div>
        )}
        {sum.duplicates > 0 && (
          <label className="chk">
            <input
              type="checkbox"
              checked={includeDup}
              onChange={(e) => setIncludeDup(e.target.checked)}
            />{' '}
            Incluir también {sum.duplicates === 1 ? 'el' : 'los'} {fmtInt(sum.duplicates)}{' '}
            {sum.duplicates === 1 ? 'duplicado' : 'duplicados'} ({fmtInt(sum.duplicateSegments)}{' '}
            {sum.duplicateSegments === 1 ? 'segmento más' : 'segmentos más'}; se cobran)
          </label>
        )}
        {needsAccept && (
          <label className={`accept-box${accept ? ' ok' : ''}`}>
            <input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} />
            <span>
              <b>
                {accept
                  ? 'Cobro por segmentos aceptado'
                  : 'Requerido: acepta el cobro por segmentos'}
              </b>
              Entiendo que algunos mensajes superan un segmento o llevan tildes o caracteres
              especiales (se envían en Unicode, 70 caracteres por segmento) y se cobra por segmento.
            </span>
          </label>
        )}
        {me?.warnRealDinama && (
          <div className="warn-box">
            <b>Ambiente conectado a Dinama real.</b> Si confirmas, los mensajes se envían a los
            teléfonos del archivo y se cobran.
            <label className="chk">
              <input
                type="checkbox"
                checked={acceptReal}
                onChange={(e) => setAcceptReal(e.target.checked)}
              />{' '}
              Entiendo que se enviará a números reales.
            </label>
          </div>
        )}
        <div className="stack">
          <label className="chk">
            <input type="radio" name="when" checked={!later} onChange={() => setLater(false)} />{' '}
            Enviar ahora
          </label>
          <label className="chk">
            <input type="radio" name="when" checked={later} onChange={() => setLater(true)} />{' '}
            Agendar (hora de Venezuela, hasta 30 días)
          </label>
          {later && (
            <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
          )}
        </div>
        <ErrorBox error={confirm.error} />
        <OkMsg show={confirm.isSuccess} when={confirm.submittedAt}>
          Envío confirmado.
        </OkMsg>
        <ActionBar
          okLabel={later ? 'Confirmar y agendar' : 'Confirmar y enviar'}
          cancelLabel="Cancelar y subir otro"
          onOk={() => confirm.mutate(undefined)}
          okDisabled={!canConfirm || confirm.isPending}
          cancelDisabled={false}
          onCancel={onReset}
          message={missing}
        />
      </section>

      {sum.invalid > 0 && (
        <section className="card">
          <h2>Filas inválidas ({fmtInt(sum.invalid)})</h2>
          <p className="note">
            No se enviarán ni se cobran. Corrija el archivo si quiere incluirlas.
          </p>
          <div className="tw">
            <table>
              <thead>
                <tr>
                  <th>Fila</th>
                  <th>Motivo</th>
                </tr>
              </thead>
              <tbody>
                {sum.invalidSample.map((r) => (
                  <tr key={r.rowNumber}>
                    <td>{r.rowNumber}</td>
                    <td>{INVALID_REASON_LABEL[r.reason] ?? r.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {sum.invalid > sum.invalidSample.length && (
            <p className="note">Se muestran las primeras {sum.invalidSample.length}.</p>
          )}
        </section>
      )}

      <section className="card">
        <h2>Vista previa (primeros {sum.preview.length})</h2>
        <div className="tw">
          <table>
            <thead>
              <tr>
                <th>Fila</th>
                <th>Teléfono</th>
                <th>Operadora</th>
                <th>Mensaje</th>
                <th className="r">Segmentos</th>
              </tr>
            </thead>
            <tbody>
              {sum.preview.map((m) => (
                <tr key={m.rowNumber}>
                  <td>{m.rowNumber}</td>
                  <td className="mono">{m.phone}</td>
                  <td>{OPERATOR_LABEL[m.operator as keyof typeof OPERATOR_LABEL] ?? m.operator}</td>
                  <td className="wrap">{m.text}</td>
                  <td className="r num">{m.segments}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

/** Texto de confirmación: un envío inmediato sale en segundos; uno agendado dice cuándo sale. */
function confirmedText(s: { status: string; scheduledAt: string | null }): string {
  if (s.status !== 'scheduled') return 'Quedó en marcha.';
  const at = s.scheduledAt ? new Date(s.scheduledAt).getTime() : 0;
  if (at <= Date.now() + 60_000) return 'Saldrá en unos segundos.';
  return `Quedó agendado para el ${fmtDateTime(s.scheduledAt)} (hora de Venezuela).`;
}
