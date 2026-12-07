#!/bin/sh
# Consistent online backup of the COBOT database (safe while the server is running), verified after writing.
# Usage: deploy/backup.sh [label]      Cron example (02:15 nightly):
#   15 2 * * * /opt/cobot-mentor/deploy/backup.sh nightly >> /var/log/cobot-backup.log 2>&1
# Copy data/backups/ off the machine as well (e.g. rsync to a university file server); a backup on the same disk is
# not a backup of the disk.
set -eu
cd "$(dirname "$0")/.."
LABEL="${1:-manual}"
if command -v docker >/dev/null 2>&1 && docker compose ps --status running cobot >/dev/null 2>&1; then
  docker compose exec -T cobot node dist-server/cli.mjs backup --label "$LABEL"
else
  node dist-server/cli.mjs backup --label "$LABEL"
fi
