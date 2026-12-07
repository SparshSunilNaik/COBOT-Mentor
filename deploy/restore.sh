#!/bin/sh
# Restores a verified backup. Stops the app first; the current database is itself backed up before being replaced.
# Usage: deploy/restore.sh data/backups/cobot-nightly-YYYY-MM-DD_HH-MM-SS.db
set -eu
cd "$(dirname "$0")/.."
FILE="${1:?usage: deploy/restore.sh <backup file under data/backups>}"
NAME="$(basename "$FILE")"
if command -v docker >/dev/null 2>&1 && [ -f docker-compose.yml ]; then
  docker compose stop cobot
  docker compose run --rm --no-deps --entrypoint node cobot dist-server/cli.mjs restore "/app/data/backups/$NAME"
  docker compose start cobot
else
  sudo systemctl stop cobot-mentor
  node dist-server/cli.mjs restore "$FILE"
  sudo systemctl start cobot-mentor
fi
echo "Restored $NAME. Check: curl -fsS http://127.0.0.1:8787/api/meta/health"
