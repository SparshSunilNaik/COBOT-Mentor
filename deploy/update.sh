#!/usr/bin/env bash
# Updates a native COBOT install to a git tag or commit, with a verified backup first and an automatic readiness check.
#   deploy/update.sh <tag-or-commit>
# On failure it prints the exact rollback command. Docker installs: see docs/DEPLOYMENT.md ("Upgrades").
set -euo pipefail
cd "$(dirname "$0")/.."
. deploy/lib.sh
REF="${1:?usage: deploy/update.sh <git tag or commit>}"
[ "$(deploy_mode)" = native ] || { echo "This script updates the native install; for Docker use the compose steps in docs/DEPLOYMENT.md." >&2; exit 1; }
[ -z "$(git status --porcelain --untracked-files=no)" ] || { echo "The working tree has local changes; the workstation should run unmodified code. Commit or discard them first." >&2; exit 1; }

PREV="$(git rev-parse HEAD)"
echo "Current: $PREV"
echo "1/5 Backup"
cli_native backup --label pre-upgrade
echo "$PREV" > .cobot-previous-ref
echo "2/5 Fetch and check out $REF"
git fetch --tags --quiet
git -c advice.detachedHead=false checkout --quiet "$REF"
echo "3/5 Build"
npm ci --no-audit --no-fund
npm run build
echo "4/5 Restart (migrations run before start, with their own backup)"
sudo systemctl restart cobot-mentor
echo "5/5 Readiness"
if wait_ready 90; then
  curl -fsS http://127.0.0.1:8787/api/meta/ready; echo
  cli_native doctor --production --no-ollama || true
  echo "Updated $PREV -> $(git rev-parse HEAD)."
else
  echo "COBOT did not become ready. Logs: journalctl -u cobot-mentor -n 100" >&2
  echo "Roll back with: deploy/rollback.sh" >&2
  exit 1
fi
