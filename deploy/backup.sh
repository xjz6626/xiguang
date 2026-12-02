#!/usr/bin/env bash
# 在线热备份脚本：使用 SQLite 在线 .backup() 协议安全快照数据库（不锁表），并增量同步 /media
set -euo pipefail

APP_DIR="${APP_DIR:-$HOME/workplace/doai}"
DATA_DIR="${DATA_DIR:-$APP_DIR/data}"
BACKUP_ROOT="${BACKUP_ROOT:-$HOME/backups/doai}"
STAMP="$(date +%Y%m%d_%H%M%S)"
SNAP_DIR="$BACKUP_ROOT/db"

mkdir -p "$SNAP_DIR" "$BACKUP_ROOT/media"

DB_SRC="$DATA_DIR/db/workbench.sqlite3"
DB_DST="$SNAP_DIR/workbench_${STAMP}.sqlite3"

if [ -f "$DB_SRC" ]; then
    "$APP_DIR/backend/.venv/bin/python" - "$DB_SRC" "$DB_DST" <<'PY'
import sqlite3, sys
src, dst = sys.argv[1], sys.argv[2]
with sqlite3.connect(src) as s, sqlite3.connect(dst) as d:
    s.backup(d)
print(f"[OK] SQLite online snapshot -> {dst}")
PY
    # 仅保留最近 14 份数据库快照
    ls -1t "$SNAP_DIR"/workbench_*.sqlite3 | tail -n +15 | xargs -r rm -f
fi

if [ -d "$DATA_DIR/media" ]; then
    rsync -a --delete "$DATA_DIR/media/" "$BACKUP_ROOT/media/"
    echo "[OK] Media synced -> $BACKUP_ROOT/media/"
fi
