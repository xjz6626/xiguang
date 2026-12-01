#!/usr/bin/env bash
# Idempotent Fedora 24/7 workstation bootstrap & systemd deployment script
set -euo pipefail

APP_DIR="${APP_DIR:-$HOME/workplace/doai}"
cd "$APP_DIR"

sed -i 's/\r$//' deploy/backup.sh deploy/rp-workbench.service deploy/setup_fedora.sh .env.example
chmod +x deploy/backup.sh deploy/setup_fedora.sh

if [ ! -f .env ]; then
    cp .env.example .env
    SECRET_HEX=$(python3 -c 'import secrets; print(secrets.token_hex(32))')
    sed -i "s|^APP_ENV=.*|APP_ENV=production|" .env
    sed -i "s|^APP_PORT=.*|APP_PORT=8866|" .env
    sed -i "s|^APP_SECRET_KEY=.*|APP_SECRET_KEY=${SECRET_HEX}|" .env
    sed -i "s|^CORS_ORIGINS=.*|CORS_ORIGINS=http://100.64.0.5:8866,http://127.0.0.1:8866,http://localhost:8866|" .env
    sed -i "s|^INDEXTTS_DIR=.*|INDEXTTS_DIR=$HOME/workplace/index-tts|" .env
    echo "[OK] Initialized $APP_DIR/.env"
fi

cd "$APP_DIR/backend"
UV_BIN="$(command -v uv || echo "$HOME/miniconda3/bin/uv")"
PY311="$(command -v python3.11 || echo "$HOME/.local/bin/python3.11")"

if [ ! -x .venv/bin/python ]; then
    "$UV_BIN" venv --python "$PY311" .venv
fi

HTTP_PROXY=http://127.0.0.1:7897 HTTPS_PROXY=http://127.0.0.1:7897 \
    "$UV_BIN" pip install --python .venv/bin/python -e ".[dev]"

.venv/bin/alembic upgrade head
.venv/bin/pytest -q

mkdir -p "$HOME/.config/systemd/user"
cp "$APP_DIR/deploy/rp-workbench.service" "$HOME/.config/systemd/user/rp-workbench.service"
systemctl --user daemon-reload
systemctl --user enable rp-workbench.service
systemctl --user restart rp-workbench.service
sleep 2
systemctl --user --no-pager status rp-workbench.service | head -n 24
