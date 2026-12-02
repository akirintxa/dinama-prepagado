import { buildApp } from './app.js';
import { createContext } from './bootstrap.js';
import { syncBcvToday } from './services/bcv.js';
import { runSchedulerTick } from './services/dispatch.js';
import { runOptOutSyncTick } from './services/optoutSync.js';

const { ctx, close } = createContext();
const app = buildApp(ctx);
ctx.logError = (err, msg) => app.log.error({ err }, msg);

// Consulta de la tasa BCV: una vez al día (si ya existe la de hoy no se repite). Si falla, se avisa en el panel.
async function syncBcv() {
  const result = await syncBcvToday(ctx);
  if (!result.ok) app.log.error(`Tasa BCV: ${result.error}. Debe cargarse manualmente.`);
  else if (result.created) app.log.info(`Tasa BCV de hoy guardada: ${result.row.rate}`);
}
void syncBcv();
const timer = setInterval(() => void syncBcv(), 30 * 60 * 1000);

// Planificador (RF-28): cada 30 s despacha los envíos agendados que ya les toca; no se solapa consigo mismo.
let ticking = false;
const scheduler = setInterval(() => {
  if (ticking) return;
  ticking = true;
  runSchedulerTick(ctx)
    .catch((err) => app.log.error({ err }, 'Falló el planificador de envíos'))
    .finally(() => {
      ticking = false;
    });
}, ctx.config.SCHEDULER_INTERVAL_SECONDS * 1000);

// Bajas (opt-out) de Dinama (T54): se revisa cada 10 minutos qué empresas ya toca sincronizar (por defecto, una vez al día).
let syncingOptOuts = false;
const optOutSync = setInterval(
  () => {
    if (syncingOptOuts) return;
    syncingOptOuts = true;
    runOptOutSyncTick(ctx)
      .catch((err) => app.log.error({ err }, 'Falló la sincronización de bajas'))
      .finally(() => {
        syncingOptOuts = false;
      });
  },
  10 * 60 * 1000,
);

const shutdown = async () => {
  clearInterval(timer);
  clearInterval(optOutSync);
  clearInterval(scheduler);
  await app.close();
  await close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

app.listen({ port: ctx.config.PORT, host: '0.0.0.0' }).catch((err) => {
  app.log.error(err);
  process.exit(1);
});
