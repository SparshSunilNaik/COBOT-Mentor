# Shared helpers for the deploy scripts (sourced, not executed).
# COBOT_DEPLOY=native|docker selects the deployment; by default docker is used only when a COBOT container exists.
deploy_mode() {
  if [ -n "${COBOT_DEPLOY:-}" ]; then echo "$COBOT_DEPLOY"; return; fi
  if command -v docker >/dev/null 2>&1 && [ -n "$(docker compose ps -a -q cobot 2>/dev/null)" ]; then echo docker; else echo native; fi
}
SERVICE_USER="${COBOT_SERVICE_USER:-cobot}"
# Run a CLI command as the service user (native) so database files keep the right owner.
cli_native() {
  if [ "$(id -un)" = "$SERVICE_USER" ]; then node dist-server/cli.mjs "$@"; else sudo -u "$SERVICE_USER" "$(command -v node)" dist-server/cli.mjs "$@"; fi
}
wait_ready() {
  for _ in $(seq 1 "${1:-60}"); do
    curl -fsS http://127.0.0.1:8787/api/meta/ready >/dev/null 2>&1 && return 0
    sleep 1
  done
  return 1
}
