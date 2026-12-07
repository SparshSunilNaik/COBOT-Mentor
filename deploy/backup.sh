#!/bin/sh
# Consistent online backup of the COBOT database (safe while the server is running), verified after writing.
# Usage: deploy/backup.sh [label]
# Native installs normally use the systemd timer instead (deploy/systemd/cobot-backup.timer, nightly 02:15).
# Copy data/backups/ off the machine as well (e.g. rsync to a university file server); a backup on the same disk is
# not a backup of the disk.
set -eu
cd "$(dirname "$0")/.."
. deploy/lib.sh
LABEL="${1:-manual}"
if [ "$(deploy_mode)" = docker ]; then
  docker compose exec -T cobot node dist-server/cli.mjs backup --label "$LABEL"
else
  cli_native backup --label "$LABEL"
fi
