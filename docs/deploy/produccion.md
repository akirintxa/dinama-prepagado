# Despliegue en producción (un solo servidor)

Guía para poner el portal en un VPS con HTTPS, para enviar mensajes por Dinama y recibir sus reportes de entrega.
Todo corre en el mismo servidor con Docker Compose: **Caddy** (HTTPS automático y web), **API**, **MySQL** y **Redis**.

> Esta guía es para un arranque básico: un servidor, sin alta disponibilidad. Si el servidor cae, el portal cae hasta que vuelva.

## 1. Qué hay que contratar

| Qué                                                                   | Para qué                                                                      | Costo aproximado (verificar antes de pagar) |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------- |
| VPS (p. ej. Contabo, gama de entrada: 4 vCPU, 8 GB RAM, Ubuntu 24.04) | Correr todo                                                                   | 5 a 7 USD al mes                            |
| Dominio o subdominio (p. ej. `prepago.midominio.com`)                 | HTTPS y URL pública para el webhook de Dinama                                 | 10 a 15 USD al año                          |
| Correo saliente por SMTP (Brevo, Resend u otro con plan gratis)       | Invitaciones, recuperación y aviso de cambio de contraseña, alertas a soporte | 0 en el plan gratis                         |

## 2. Preparar el dominio y el servidor

1. **DNS**: crea un registro `A` de tu dominio (`prepago.midominio.com`) hacia la IP pública del VPS. Espera a que propague (`ping prepago.midominio.com` debe mostrar esa IP). Sin esto Caddy no puede sacar el certificado.
2. **Entrar por SSH** al servidor (el proveedor te da la IP y la clave). Crea un usuario propio y deja de usar `root`:
   ```bash
   adduser dinama && usermod -aG sudo dinama
   ```
   Copia tu clave pública a ese usuario y desactiva el acceso por clave de `root` y por contraseña (`/etc/ssh/sshd_config`: `PermitRootLogin no`, `PasswordAuthentication no`).
3. **Cortafuegos**: solo SSH, HTTP y HTTPS.
   ```bash
   sudo ufw allow OpenSSH && sudo ufw allow 80/tcp && sudo ufw allow 443/tcp && sudo ufw enable
   ```
4. **Instalar Docker** (con el plugin de Compose): sigue https://docs.docker.com/engine/install/ubuntu/ y agrega tu usuario al grupo `docker`.
5. **Actualizaciones de seguridad automáticas**: `sudo apt install unattended-upgrades`.

## 3. Instalar la aplicación

```bash
sudo mkdir -p /opt/dinama-prepagado && sudo chown dinama: /opt/dinama-prepagado
git clone https://github.com/akirintxa/dinama-prepagado.git /opt/dinama-prepagado
cd /opt/dinama-prepagado
cp infra/.env.prod.example infra/.env.prod
chmod 600 infra/.env.prod
```

El repositorio es privado: usa una _deploy key_ de solo lectura (Settings → Deploy keys en GitHub) o un token de acceso personal.

Edita `infra/.env.prod`:

- `DOMAIN`: tu dominio, sin `https://`.
- `MYSQL_ROOT_PASSWORD` y `MYSQL_PASSWORD`: genera con `openssl rand -hex 16` (solo letras y números, para no romper la URL de la base).
- `SECRET_ENCRYPTION_KEY`: `openssl rand -hex 32`. **Guárdala también fuera del servidor** (gestor de contraseñas). Con ella se cifran las API keys de Dinama; si se pierde, hay que volver a cargarlas.
- `DINAMA_API_URL`: la URL base real de Dinama (sin la ruta `/services/messages`).
- `SMTP_*`, `MAIL_FROM`, `SUPPORT_EMAIL`: datos del proveedor de correo. `MAIL_FROM` debe ser un remitente verificado en ese proveedor.

## 4. Levantar

```bash
cd /opt/dinama-prepagado
docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod up -d --build
docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod ps
```

Las migraciones de la base corren solas al arrancar la API. Abre `https://tu-dominio/health`: debe responder bien. La primera vez Caddy tarda unos segundos en obtener el certificado.

## 5. Crear el primer administrador

```bash
docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod exec api \
  pnpm --filter @dinama/api admin:create correo@dominio.com "Nombre Apellido" "ClaveSegura-123"
```

Entra a `https://tu-dominio` con ese usuario y cambia la clave desde Mi cuenta. Desde ahí: carga la tasa BCV, las tarifas y los productos, y crea la empresa con su Service ID y su API key de Dinama.

## 6. Conectar con Dinama (reportes de entrega)

1. En el portal, abre la empresa → Conexión y copia su **ruta del webhook**: `/webhooks/dinama/<token>`.
2. Entrega a Dinama la URL completa: `https://tu-dominio/webhooks/dinama/<token>`.
3. Pregunta a Dinama si necesita autorizar la IP del servidor (la IP pública del VPS) para aceptar nuestras llamadas, o si ellos restringen por IP de origen del webhook.
4. Haz una prueba real con un solo número propio (tu teléfono): el envío debe pasar a Despachado y luego mostrar la entrega. Con ese envío también se confirma el formato de los reportes.

## 7. Respaldos

El script `infra/backup.sh` guarda la base y los Excel cargados en `/opt/dinama-prepagado/backups` y borra los de más de 14 días. Prográmalo cada noche:

```bash
crontab -e
# 0 3 * * * cd /opt/dinama-prepagado && infra/backup.sh >> backups/backup.log 2>&1
```

Los respaldos en el mismo servidor no protegen de perderlo. Copia la carpeta `backups` fuera del servidor con regularidad (otro VPS, almacenamiento de objetos o tu computador, por ejemplo con `rsync`). Verifica que sepas restaurar:

```bash
gunzip -c backups/db-AAAAMMDD-HHMMSS.sql.gz | docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod exec -T mysql sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" dinama'
```

## 8. Actualizar a una versión nueva

```bash
cd /opt/dinama-prepagado && git pull
docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod up -d --build
```

Haz un respaldo antes (`infra/backup.sh`) si la versión trae migraciones. Los envíos agendados que aún no salieron se despachan solos al volver la API. Un envío que justo estaba saliendo cuando se reinició puede quedar "En proceso": revísalo antes de reintentar, porque lo ya enviado no debe repetirse (hoy no hay retoma automática de esos).

## 9. Revisar que funciona

- `docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod logs -f api`: registros de la API.
- No debe aparecer la banda roja de "Dinama REAL": en producción (`APP_ENV=production`) está desactivada a propósito.
- Antes de abrir a clientes: correo de invitación llega, recuperación de contraseña funciona, tasa BCV del día cargada, un envío de prueba entregado, y un respaldo restaurado en una base de prueba.

## Cosas que quedan pendientes (no incluidas aquí)

- Monitoreo y alertas externas (que avisen si el portal cae).
- Cola de trabajos con reintentos fuera del proceso de la API (hoy el planificador corre dentro de la API).
- Segundo factor de autenticación para administradores.
