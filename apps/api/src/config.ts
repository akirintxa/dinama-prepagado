import { z } from 'zod';

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().default('redis://127.0.0.1:6379'),
  PORT: z.coerce.number().default(3000),
  /** `production` oculta la advertencia de "Dinama real"; en cualquier otro ambiente se muestra si no se usa el simulador. */
  APP_ENV: z.enum(['dev', 'production']).default('dev'),
  APP_BASE_URL: z.string().default('http://localhost:5173'),
  /** Llave AES-256-GCM (64 caracteres hex) para cifrar las API keys de Dinama. */
  SECRET_ENCRYPTION_KEY: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, 'SECRET_ENCRYPTION_KEY debe tener 64 caracteres hexadecimales'),
  SMTP_HOST: z.string().default('127.0.0.1'),
  SMTP_PORT: z.coerce.number().default(1025),
  /** Usuario y clave del correo saliente (vacíos en desarrollo con Mailpit). */
  SMTP_USER: z.string().default(''),
  SMTP_PASS: z.string().default(''),
  /** `true` para TLS directo (puerto 465); con `false` y puerto 587 se usa STARTTLS si el servidor lo ofrece. */
  SMTP_SECURE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  /** `true` cuando la API está detrás de un proxy (Caddy): toma la IP real del cliente del encabezado X-Forwarded-For. */
  TRUST_PROXY: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  MAIL_FROM: z.string().default('Dinama Prepago <no-responder@dinama.local>'),
  SUPPORT_EMAIL: z.string().default('pmtester2022@gmail.com'),
  BCV_API_URL: z.string().default('https://ve.dolarapi.com/v1/dolares/oficial'),
  SESSION_IDLE_MINUTES: z.coerce.number().default(30),
  /** Carpeta donde se guardan los Excel cargados (volumen en Docker). */
  UPLOAD_DIR: z.string().default('./data/uploads'),
  /** API de Dinama; en desarrollo apunta al simulador (apps/dinama-sim). */
  DINAMA_API_URL: z.string().default('http://127.0.0.1:4010'),
  DINAMA_TIMEOUT_MS: z.coerce.number().default(30000),
  /** Esperas entre los 3 intentos cuando Dinama no responde (RF-30), en milisegundos. */
  DISPATCH_RETRY_DELAYS_MS: z.string().default('5000,30000'),
  /** Cada cuántos segundos el planificador busca envíos que ya les toca (RF-28). */
  /** Horas que un envío subido y no confirmado espera antes de descartarse solo (0 = nunca). */
  READY_EXPIRE_HOURS: z.coerce.number().default(24),
  SCHEDULER_INTERVAL_SECONDS: z.coerce.number().default(30),
  /** Cada cuántas horas se sincronizan las bajas (opt-out) con Dinama; 0 apaga la sincronización automática. */
  OPTOUT_SYNC_INTERVAL_HOURS: z.coerce.number().default(24),
  MAX_UPLOAD_MB: z.coerce.number().default(50),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const detail = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Configuración inválida: ${detail}`);
  }
  return parsed.data;
}
