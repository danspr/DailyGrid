#!/usr/bin/env sh
set -eu

DATA_DIR="${DATA_DIR:-/app/data}"
BACKUP_DIR="${BACKUP_DIR:-/app/backups}"
mkdir -p "$DATA_DIR" "$BACKUP_DIR"

echo "[entrypoint] Checking SQLite database integrity and pending schema updates..."
node --no-warnings /app/scripts/db-check.mjs --apply

echo "[entrypoint] Starting DailyGrid server..."
exec "$@"
