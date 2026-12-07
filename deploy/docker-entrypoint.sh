#!/bin/sh
# Container entrypoint: apply pending migrations (the CLI takes a verified backup first when the database already
# exists and has pending migrations), then hand PID 1 to the server so SIGTERM reaches it for a graceful shutdown.
set -eu
node dist-server/cli.mjs migrate
exec "$@"
