#!/usr/bin/env bash
# Rolls a native install back to the previous release (recorded by update.sh) and, if needed, its database.
#   deploy/rollback.sh                      # previous code; keep the current database
#   deploy/rollback.sh --restore-db         # previous code AND the newest pre-upgrade backup (data written since is lost)
#   deploy/rollback.sh <ref> [backup file]  # explicit
# Migrations are forward-only: if the failed release applied a migration, restore the database together with the code.
set -euo pipefail
cd "$(dirname "$0")/.."
. deploy/lib.sh
RESTORE=0 REF="" BACKUP=""
for a in "$@"; do
  case "$a" in
    --restore-db) RESTORE=1 ;;
    *.db) BACKUP="$a"; RESTORE=1 ;;
    *) REF="$a" ;;
  esac
done
[ -n "$REF" ] || REF="$(cat .cobot-previous-ref 2>/dev/null || true)"
[ -n "$REF" ] || { echo "No previous release recorded; pass a git tag or commit." >&2; exit 1; }
if [ "$RESTORE" = 1 ] && [ -z "$BACKUP" ]; then BACKUP="$(ls -t data/backups/cobot-pre-upgrade-*.db 2>/dev/null | head -1 || true)"; fi
[ "$RESTORE" = 0 ] || [ -f "$BACKUP" ] || { echo "No pre-upgrade backup found." >&2; exit 1; }

echo "Roll back code to $REF$([ "$RESTORE" = 1 ] && echo " and restore $BACKUP")."
[ "$RESTORE" = 0 ] || echo "WARNING: data written after that backup will be lost (a pre-restore copy is kept)."
read -r -p "Continue? [y/N] " a; [ "$a" = y ] || [ "$a" = Y ] || exit 1

sudo systemctl stop cobot-mentor
git -c advice.detachedHead=false checkout --quiet "$REF"
npm ci --no-audit --no-fund
npm run build
[ "$RESTORE" = 0 ] || cli_native restore "$BACKUP"
sudo systemctl start cobot-mentor
wait_ready 90 && { curl -fsS http://127.0.0.1:8787/api/meta/ready; echo; echo "Rolled back to $REF."; } || { echo "Not ready; journalctl -u cobot-mentor -n 100" >&2; exit 1; }
