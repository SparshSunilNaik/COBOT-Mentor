#!/bin/sh
# Linux container startup check (run on a Linux machine with Docker; not runnable on the Windows development laptop).
# Builds the image, starts it with a throwaway data directory and test-only secrets, checks health and security posture,
# then stops it with SIGTERM and checks that it shut down gracefully. Does not touch ./data or any real database.
set -eu
cd "$(dirname "$0")/.."
IMAGE=cobot-mentor:smoke
NAME=cobot-smoke
PORT=18787
DATA="$(mktemp -d)"
cleanup() { docker rm -f "$NAME" >/dev/null 2>&1 || true; rm -rf "$DATA"; }
trap cleanup EXIT
chmod 0777 "$DATA"

docker build -t "$IMAGE" .
docker run -d --name "$NAME" --network host --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges:true \
  -e APP_ENV=production -e HOST=127.0.0.1 -e PORT="$PORT" \
  -e SESSION_SECRET="$(head -c 32 /dev/urandom | base64 | tr -d '\n')" -e PUBLIC_ORIGIN=https://cobot.invalid \
  -e OLLAMA_BASE_URL=http://127.0.0.1:11434 \
  -v "$DATA:/app/data" "$IMAGE"

for i in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:$PORT/api/meta/health" >/dev/null 2>&1; then break; fi
  sleep 1
done
curl -fsS "http://127.0.0.1:$PORT/api/meta/health"; echo
[ "$(docker inspect -f '{{.Config.User}}' "$NAME")" = "node" ] && echo "ok   runs as non-root"
curl -fsS -o /dev/null -w "%{http_code}\n" "http://127.0.0.1:$PORT/api/meta/demo-accounts" | grep -q 404 && echo "ok   demo accounts hidden in production"
curl -fsSI "http://127.0.0.1:$PORT/" | grep -qi "strict-transport-security" && echo "ok   HSTS on the web app"
docker logs "$NAME" 2>&1 | grep -q '"msg":"server started"' && echo "ok   server started"
[ -f "$DATA/cobot.db" ] && echo "ok   database created in the volume"

START=$(date +%s)
docker stop -t 30 "$NAME" >/dev/null
echo "stopped in $(( $(date +%s) - START ))s"
docker logs "$NAME" 2>&1 | grep -q '"msg":"shutdown complete"' && echo "ok   graceful shutdown" || { echo "FAIL no graceful shutdown log"; exit 1; }
