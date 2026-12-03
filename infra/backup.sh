#!/usr/bin/env bash
# Copia de seguridad de la base de datos (y de los Excel cargados). Se guarda en ./backups y se borra lo de más de 14 días.
# Uso (desde la raíz del repo en el servidor): infra/backup.sh
# Programar cada noche:  0 3 * * * cd /opt/dinama-prepagado && infra/backup.sh >> backups/backup.log 2>&1
set -euo pipefail
cd "$(dirname "$0")/.."
COMPOSE=(docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod)
STAMP=$(date -u +%Y%m%d-%H%M%S)
mkdir -p backups
"${COMPOSE[@]}" exec -T mysql sh -c 'mysqldump -uroot -p"$MYSQL_ROOT_PASSWORD" --single-transaction --routines --triggers dinama' \
  | gzip > "backups/db-$STAMP.sql.gz"
"${COMPOSE[@]}" exec -T api tar -C /data -czf - uploads > "backups/uploads-$STAMP.tar.gz"
find backups -name 'db-*.sql.gz' -mtime +14 -delete
find backups -name 'uploads-*.tar.gz' -mtime +14 -delete
echo "Respaldo listo: backups/db-$STAMP.sql.gz"
