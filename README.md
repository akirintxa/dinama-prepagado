# Dinama Prepagado

Portal web para controlar servicios **prepagados de SMS** sobre el servicio CPaaS de Dinama: saldo en Bs por lotes, carga y agendamiento de envíos desde plantillas Excel, seguimiento de entregas y reportes, con dos roles principales (Cliente y Administrador Dinama).

El proyecto se desarrolla con **Spec-Driven Development (SDD)**. La constitución, las especificaciones, el plan y las tareas viven en la carpeta de documentación del proyecto (fuera de este repositorio) y mandan sobre el código.

## Requisitos

- Node.js 22 (ver `.nvmrc`) y pnpm 10 (`corepack enable`)
- Docker (para MySQL 8, Redis y Mailpit en desarrollo)

## Puesta en marcha

```bash
pnpm install
cp infra/.env.example infra/.env
docker compose -f infra/docker-compose.dev.yml --env-file infra/.env up -d --wait
export DATABASE_URL=mysql://dinama:dinama_dev_pw@127.0.0.1:3306/dinama_dev
pnpm db:migrate
pnpm test
```

### Probar la aplicación completa (api + web)

```bash
cp infra/.env.example infra/.env
# genere la clave de cifrado y péguela en SECRET_ENCRYPTION_KEY de infra/.env
openssl rand -hex 32
docker compose -f infra/docker-compose.dev.yml --env-file infra/.env --profile app up --build
```

- Web: http://localhost:5173 · Correo de desarrollo (Mailpit): http://localhost:8025
- Con `SEED_DEMO=1` se crean datos demo. Clave de todas las cuentas: `Demo-Dinama-2026`
  - Administrador Dinama: `admin@dinama.demo`
  - Administrador de empresa: `cliente.admin@empresa.demo`
  - Usuario de empresa: `cliente.usuario@empresa.demo`
- Sin demo, cree el primer administrador con `pnpm admin:create`.
- Los envíos salen contra un **simulador de Dinama** (servicio `dinama-sim`, puerto 4010): acepta los envíos y manda los avisos de entrega al webhook de la empresa demo (un 5 % queda "con error"; se cambia con `SIM_ERROR_RATE`). Ajustes: `SIM_DLR_DELAY_MS`, `SIM_CALLBACK_URL`.
- Los Excel cargados se guardan en el volumen `uploads_data`.
- La tasa BCV se consulta a DolarApi; si no hay acceso, el administrador la carga a mano (con motivo).

Si el puerto 3306 ya está en uso, cambie `MYSQL_PORT` en `infra/.env` y el puerto de `DATABASE_URL`.

## Comandos

| Comando                             | Qué hace                                                          |
| ----------------------------------- | ----------------------------------------------------------------- |
| `pnpm test`                         | Ejecuta los tests (los de base de datos requieren `DATABASE_URL`) |
| `pnpm lint`                         | ESLint                                                            |
| `pnpm format` / `pnpm format:check` | Prettier                                                          |
| `pnpm typecheck`                    | TypeScript en todos los paquetes                                  |
| `pnpm db:migrate`                   | Aplica las migraciones de MySQL                                   |

## Estructura

- `packages/core`: lógica pura del negocio, sin E/S
- `apps/api`: API Fastify (autenticación, empresas, catálogo, recargas, usuarios)
- `apps/web`: interfaz React + Vite
- `packages/db`: esquema Drizzle, migraciones y conexión a MySQL
- `infra/`: Docker Compose y variables de entorno de ejemplo
