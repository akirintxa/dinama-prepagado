# Probar el portal Prepago Dinama en tu computador

Esta carpeta levanta el portal completo (Cliente y Administrador Dinama) con datos de ejemplo.
**Por defecto no se envía ningún SMS real**: los envíos van a un simulador de Dinama.

## Lo que necesitas

- **Docker Desktop** (Windows, Mac o Linux): https://www.docker.com/products/docker-desktop/
- Unos 3 GB libres de disco y conexión a internet para la primera descarga.
- Los puertos **5173** (portal) y **8025** (correos de la demo) libres.

## Paso a paso

1. Abre Docker Desktop y espera a que diga que está en ejecución.
2. Consigue esta carpeta (`demo`). Puedes descargar el repositorio como ZIP (no necesitas Git) desde
   https://github.com/akirintxa/dinama-prepagado (botón **Code → Download ZIP**) o clonarlo con `git clone`.
3. Abre una terminal (en Windows, PowerShell) dentro de la carpeta `demo`.
4. Ejecuta:

   ```bash
   docker compose up -d
   ```

   La primera vez descarga las imágenes y puede tardar varios minutos.

5. Espera 1 o 2 minutos y abre **http://localhost:5173**.

Si prefieres construir la imagen en tu computador en lugar de descargarla (más lento, necesita el repositorio completo):

```bash
docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build
```

## Cuentas de ejemplo

La clave de todas es `Demo-Dinama-2026`.

| Rol                      | Correo                         |
| ------------------------ | ------------------------------ |
| Administrador Dinama     | `admin@dinama.demo`            |
| Administrador de empresa | `cliente.admin@empresa.demo`   |
| Usuario de empresa       | `cliente.usuario@empresa.demo` |

La empresa de ejemplo ya tiene un saldo inicial (una bolsa de 15.000 SMS), así que puedes enviar desde el primer momento.
Hay archivos Excel de ejemplo en la carpeta `ejemplos/` que te entregamos aparte.

## Qué puedes probar

- Como **Administrador Dinama**: empresas, productos, tarifas, tasa BCV, recargas, lista negra, contenido prohibido.
- Como **cliente**: cargar un Excel, revisar el costo, confirmar o agendar un envío, ver entregas y reportes, usuarios.
- Los **correos** del sistema (invitaciones, cambio de clave) no salen a internet: se ven en http://localhost:8025.
- Los avisos de entrega los genera el simulador a los pocos segundos; alrededor de un 5 % queda "con error" a propósito.

## Probar con Dinama real (opcional)

Solo si tienes tu propia API key de Dinama. **Se enviarán SMS reales y se cobrará según tu contrato.**

1. Copia `.env.example` a `.env` y pon la dirección de la API de Dinama en `DINAMA_API_URL=`.
2. Aplica el cambio: `docker compose up -d`.
3. Entra como Administrador Dinama → Empresas → _Empresa Demo_ y carga tu **API key** y tu **serviceSID**.

Notas: el portal muestra una banda roja mientras apunte a Dinama real. Los avisos de entrega (recibos) de Dinama no llegan a un
computador personal (no es accesible desde internet), así que los envíos reales quedarán como "Despachado" sin entregas confirmadas.
Tu API key se guarda cifrada en tu base de datos local y no sale de tu computador.

## Comandos útiles

| Qué quieres hacer                            | Comando                                        |
| -------------------------------------------- | ---------------------------------------------- |
| Ver si todo está encendido                   | `docker compose ps`                            |
| Ver los mensajes del sistema (si algo falla) | `docker compose logs -f api`                   |
| Apagar (conserva tus datos)                  | `docker compose down`                          |
| Volver a encender                            | `docker compose up -d`                         |
| Actualizar a la última versión               | `docker compose pull` y `docker compose up -d` |
| **Borrar todo** y empezar de cero            | `docker compose down -v`                       |

## Problemas frecuentes

- **"port is already allocated" (puerto ocupado)**: otro programa usa el 5173 (portal) o el 8025 (correos). Si es un contenedor de Docker, búscalo con `docker ps` y apágalo con `docker stop <nombre>`. Si prefieres no apagar nada, copia `.env.example` a `.env` y cambia `WEB_PORT` y `MAILPIT_WEB_PORT` (por ejemplo `5174` y `8026`); luego ejecuta `docker compose up -d` otra vez y abre el puerto nuevo.
- **La página no abre al minuto**: la primera vez la base de datos tarda en prepararse. Revisa `docker compose ps` (el `api` debe decir _healthy_).
- **"La tasa BCV no está disponible"**: sin internet, el portal usa una tasa de ejemplo. El administrador puede cargarla a mano.
- **Mac con chip M1/M2/M3**: funciona; la imagen es compatible con ARM.

## Para el equipo de desarrollo: publicar la imagen

La imagen se publica en `ghcr.io/akirintxa/dinama-prepagado` con el workflow **Publicar imagen** (Actions → Run workflow, o creando una etiqueta `demo-AAAAMMDD`).
La primera vez hay que dejar el paquete **público** en GitHub (Packages → Package settings → Change visibility) para que se pueda descargar sin iniciar sesión.
