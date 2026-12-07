#!/bin/sh
# Restores a verified backup. Stops the app first; the current database is itself backed up before being replaced.
# Usage: deploy/restore.sh data/backups/cobot-nightly-YYYY-MM-DD_HH-MM-SS.db
# Everything written after that backup was taken is lost (it stays in the automatic pre-restore copy).
set -eu
cd "$(dirname "$0")/.."
. deploy/lib.sh
FILE="${1:?usage: deploy/restore.sh <backup file under data/backups>}"
NAME="$(basename "$FILE")"
[ -f "data/backups/$NAME" ] || { echo "Not found: data/backups/$NAME" >&2; exit 1; }
if [ "$(deploy_mode)" = docker ]; then
  docker compose stop cobot
  docker compose run --rm --no-deps --entrypoint node cobot dist-server/cli.mjs restore "/app/data/backups/$NAME"
  docker compose start cobot
else
  sudo systemctl stop cobot-mentor
  cli_native restore "data/backups/$NAME"
  sudo systemctl start cobot-mentor
fi
wait_ready 60 && echo "Restored $NAME; COBOT is ready." || { echo "COBOT did not become ready; check the logs." >&2; exit 1; }
