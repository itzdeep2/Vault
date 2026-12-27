#!/usr/bin/env bash
set -euo pipefail

APP_DIR="/opt/vault/app"
ENV_FILE="/opt/vault/vault.env"
SERVICE="vault.service"
BACKUP_DIR="/opt/vault/backups/$(date +%Y%m%d_%H%M%S)"

echo "[1/6] Creating backup in $BACKUP_DIR"
mkdir -p "$BACKUP_DIR"
sudo systemctl stop "$SERVICE" || true
cp -a "$APP_DIR" "$BACKUP_DIR/app"
cp -a "$ENV_FILE" "$BACKUP_DIR/vault.env"

echo "[2/6] Running additive SQLite migration"
DB_PATH=$(grep -E '^DATABASE_PATH=' "$ENV_FILE" | cut -d '=' -f2- || echo "$APP_DIR/vault.db")
sqlite3 "$DB_PATH" < "$APP_DIR/migrations/003_vault_intel.sql"

echo "[3/6] Installing Node dependencies"
cd "$APP_DIR"
npm install --omit=dev

echo "[4/6] Running automated test suite"
node --test test/intel-sync.test.mjs

echo "[5/6] Restarting systemd service"
sudo systemctl daemon-reload
sudo systemctl start "$SERVICE"
sudo systemctl is-active --quiet "$SERVICE"

echo "[6/6] Upgrade complete. Backup stored at $BACKUP_DIR"
echo "Rollback command:"
echo "sudo systemctl stop $SERVICE && rm -rf $APP_DIR && cp -a $BACKUP_DIR/app $APP_DIR && cp -a $BACKUP_DIR/vault.env $ENV_FILE && sudo systemctl start $SERVICE"
