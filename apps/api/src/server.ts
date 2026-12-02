import { buildApp } from './app.js';
import { createContext } from './bootstrap.js';
import { syncBcvToday } from './services/bcv.js';
import { runSchedulerTick } from './services/dispatch.js';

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

const shutdown = async () => {
  clearInterval(timer);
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
