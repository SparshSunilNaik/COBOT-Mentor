#!/usr/bin/env bash
# COBOT Mentor — native installer for Ubuntu with systemd (the default deployment path).
#
# Run it from the cloned repository as your normal admin user (NOT root); it asks before every privileged change and
# uses sudo only for those. It is safe to re-run: finished steps are detected and skipped.
#
#   deploy/install.sh                       # interactive
#   deploy/install.sh --dry-run             # show what would happen, change nothing
#   deploy/install.sh --origin https://cobot.example.edu --mentor-model <tag> --assessment-model <tag>
#   deploy/install.sh --yes --start         # unattended: answer yes to the privileged steps and start the service
#
# It never installs system packages, never changes firewall rules, never downloads models, never overwrites an existing
# .env or a different existing systemd unit (use --replace-units after reviewing the diff), and never makes Ollama or
# the app server listen on a public interface.
set -euo pipefail

APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
SERVICE_USER="cobot"
YES=0 DRY=0 START=0 REPLACE_UNITS=0
ORIGIN="" MENTOR_MODEL="" ASSESSMENT_MODEL=""
MIN_NODE_MAJOR=24 MIN_NODE_MINOR=7

while [ $# -gt 0 ]; do
  case "$1" in
    --yes) YES=1 ;;
    --dry-run) DRY=1 ;;
    --start) START=1 ;;
    --replace-units) REPLACE_UNITS=1 ;;
    --user) SERVICE_USER="$2"; shift ;;
    --origin) ORIGIN="$2"; shift ;;
    --mentor-model) MENTOR_MODEL="$2"; shift ;;
    --assessment-model) ASSESSMENT_MODEL="$2"; shift ;;
    -h|--help) sed -n '2,16p' "$0"; exit 0 ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
  shift
done

bold() { printf '\n\033[1m%s\033[0m\n' "$*"; }
ok() { printf '  ok    %s\n' "$*"; }
note() { printf '  note  %s\n' "$*"; }
die() { printf '  FAIL  %s\n' "$*" >&2; exit 1; }
run() { printf '  + %s\n' "$*"; [ "$DRY" = 1 ] || "$@"; }
priv() { printf '  + sudo %s\n' "$*"; [ "$DRY" = 1 ] || sudo "$@"; }
as_service() { printf '  + sudo -u %s %s\n' "$SERVICE_USER" "$*"; [ "$DRY" = 1 ] || sudo -u "$SERVICE_USER" "$@"; }
ask() {
  [ "$YES" = 1 ] && return 0
  [ "$DRY" = 1 ] && { printf '  ?     %s [dry-run: would ask]\n' "$1"; return 0; }
  read -r -p "  ?     $1 [y/N] " a; [ "$a" = y ] || [ "$a" = Y ]
}

cd "$APP_DIR"

# ---------------------------------------------------------------- 1. Preflight (read-only)
bold "1/9  Checking prerequisites (nothing is installed automatically)"
[ "$(uname -s)" = Linux ] || die "This installer is for Linux. On Windows use start-local.cmd for development."
[ "$(id -u)" != 0 ] || die "Run as your normal admin user, not root; sudo is requested only for privileged steps."
command -v systemctl >/dev/null || die "systemd is required for the native path (or use docker compose, see docs/DEPLOYMENT.md)."
for c in node npm git curl ss sudo; do command -v "$c" >/dev/null || die "'$c' is missing. Install it first (e.g. sudo apt install $c; Node.js 24 LTS: see docs/WORKSTATION_QUICKSTART.md)."; done
NODE_BIN="$(command -v node)"
NODE_V="$(node -p 'process.versions.node')"
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>$MIN_NODE_MAJOR||(a===$MIN_NODE_MAJOR&&b>=$MIN_NODE_MINOR)?0:1)" ||
  die "Node.js $NODE_V is too old; $MIN_NODE_MAJOR.$MIN_NODE_MINOR or newer is required."
ok "Node.js $NODE_V at $NODE_BIN"
case "$NODE_BIN" in /home/*|/root/*) die "Node.js is installed under a home directory ($NODE_BIN); the hardened service cannot read it (ProtectHome). Install a system-wide Node.js (e.g. NodeSource packages) first." ;; esac
case "$APP_DIR" in /home/*|/root/*) die "The repository is under a home directory ($APP_DIR). Clone it to /opt/cobot-mentor instead (see quickstart)." ;; esac
[ -f package.json ] && [ -d migrations ] || die "$APP_DIR does not look like the COBOT repository."
ok "Repository at $APP_DIR"

# Ollama must answer on loopback and must not listen on a public interface.
if curl -fsS --max-time 3 http://127.0.0.1:11434/api/version >/dev/null 2>&1; then
  ok "Ollama answers on 127.0.0.1:11434 ($(curl -fsS http://127.0.0.1:11434/api/version))"
else
  note "Ollama does not answer on 127.0.0.1:11434. The app will run, but the mentor stays unavailable until it does."
fi
if ss -ltnH 2>/dev/null | awk '{print $4}' | grep -Eq '^(0\.0\.0\.0|\*|\[::\]):11434$'; then
  die "Ollama listens on ALL interfaces (port 11434). It has no authentication. Bind it to loopback first:
        sudo systemctl edit ollama   ->   [Service]  Environment=\"OLLAMA_HOST=127.0.0.1:11434\"
        sudo systemctl restart ollama   (see docs/DEPLOYMENT.md, 'Keep Ollama private')"
fi
ok "Ollama is not exposed on a public interface"
if ss -ltnH 2>/dev/null | awk '{print $4}' | grep -Eq ':8787$'; then
  note "Something already listens on port 8787 (an earlier COBOT install is fine)."
fi

# ---------------------------------------------------------------- 2. Build
bold "2/9  Installing dependencies and building (as $(id -un), no sudo)"
run npm ci --no-audit --no-fund
run npm run build

# ---------------------------------------------------------------- 3. Service user
bold "3/9  Service account '$SERVICE_USER'"
if id "$SERVICE_USER" >/dev/null 2>&1; then
  ok "user $SERVICE_USER exists"
elif ask "Create the system user '$SERVICE_USER' (no login shell, no home directory)?"; then
  priv useradd --system --no-create-home --home-dir "$APP_DIR" --shell /usr/sbin/nologin "$SERVICE_USER"
else
  die "A service user is required."
fi

# ---------------------------------------------------------------- 4. Environment file
bold "4/9  Configuration (.env)"
if [ -f .env ]; then
  ok ".env exists and is left unchanged"
else
  [ -n "$ORIGIN" ] || { [ "$DRY" = 1 ] && ORIGIN="https://<host>" || read -r -p "  ?     Public https origin users will open (e.g. https://cobot.dept.university.edu): " ORIGIN; }
  case "$ORIGIN" in https://*) ;; *) die "The public origin must start with https:// (HTTPS is required for production)." ;; esac
  if [ -z "$MENTOR_MODEL" ] && [ "$DRY" = 0 ] && [ -f dist-server/cli.mjs ]; then
    OLLAMA_BASE_URL=http://127.0.0.1:11434 node dist-server/cli.mjs models || true
    read -r -p "  ?     Mentor model tag (exactly as listed; leave empty to set later): " MENTOR_MODEL
    read -r -p "  ?     Assessment model tag (empty = same as mentor): " ASSESSMENT_MODEL
  fi
  [ -n "$ASSESSMENT_MODEL" ] || ASSESSMENT_MODEL="$MENTOR_MODEL"
  SECRET="$(node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))")"
  if [ "$DRY" = 0 ]; then
    umask 077
    sed -e "s|^APP_ENV=.*|APP_ENV=production|" \
        -e "s|^SESSION_SECRET=.*|SESSION_SECRET=$SECRET|" \
        -e "s|^PUBLIC_ORIGIN=.*|PUBLIC_ORIGIN=$ORIGIN|" \
        -e "s|^TRUST_PROXY=.*|TRUST_PROXY=true|" \
        -e "s|^OLLAMA_BASE_URL=.*|OLLAMA_BASE_URL=http://127.0.0.1:11434|" \
        -e "s|^OLLAMA_MENTOR_MODEL=.*|OLLAMA_MENTOR_MODEL=$MENTOR_MODEL|" \
        -e "s|^OLLAMA_ASSESSMENT_MODEL=.*|OLLAMA_ASSESSMENT_MODEL=$ASSESSMENT_MODEL|" \
        .env.example > .env
    umask 022
  fi
  ok "wrote .env (random SESSION_SECRET generated; it is not printed)"
fi
if ask "Restrict .env to you and the service group (chgrp $SERVICE_USER, mode 640)?"; then
  priv chgrp "$SERVICE_USER" .env
  run chmod 640 .env
fi

# ---------------------------------------------------------------- 5. Data directory
bold "5/9  Data directory ($APP_DIR/data)"
run mkdir -p data
if [ "$(stat -c %U data 2>/dev/null || echo none)" = "$SERVICE_USER" ]; then
  ok "data/ already owned by $SERVICE_USER"
elif ask "Give $SERVICE_USER ownership of data/ (database and backups, mode 750)?"; then
  priv mkdir -p data/backups
  priv chown -R "$SERVICE_USER:$SERVICE_USER" data
  priv chmod 750 data data/backups
fi

# ---------------------------------------------------------------- 6. Database
bold "6/9  Database migrations"
as_service "$NODE_BIN" dist-server/cli.mjs migrate

# ---------------------------------------------------------------- 7. systemd units
bold "7/9  systemd units"
render() { sed -e "s|@APP_DIR@|$APP_DIR|g" -e "s|@NODE@|$NODE_BIN|g" -e "s|@USER@|$SERVICE_USER|g" "deploy/systemd/$1"; }
CHANGED=0
for unit in cobot-mentor.service cobot-backup.service cobot-backup.timer; do
  target="/etc/systemd/system/$unit"
  tmp="$(mktemp)"; render "$unit" > "$tmp"
  if [ -f "$target" ] && cmp -s "$tmp" "$target"; then
    ok "$unit is up to date"
  elif [ -f "$target" ] && [ "$REPLACE_UNITS" = 0 ]; then
    note "$target exists and differs; it was NOT replaced. Review the difference and re-run with --replace-units:"
    diff -u "$target" "$tmp" || true
  elif ask "Install $target?"; then
    priv install -m 0644 "$tmp" "$target"; CHANGED=1
  fi
  rm -f "$tmp"
done
[ "$CHANGED" = 1 ] && priv systemctl daemon-reload
if ask "Enable cobot-mentor (start on boot) and the nightly backup timer?"; then
  priv systemctl enable cobot-mentor.service cobot-backup.timer
  priv systemctl start cobot-backup.timer
fi

# ---------------------------------------------------------------- 8. First administrator
bold "8/9  First administrator"
HODS="$( [ "$DRY" = 1 ] && echo 0 || sudo -u "$SERVICE_USER" "$NODE_BIN" -e "
  const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(process.argv[1],{readOnly:true});
  console.log(d.prepare(\"SELECT COUNT(*) n FROM users WHERE role='hod'\").get().n)" "$APP_DIR/data/cobot.db" 2>/dev/null || echo 0)"
if [ "$HODS" != 0 ]; then
  ok "$HODS HOD account(s) exist"
else
  note "No administrator yet. Create the first HOD (the password is read without echo and never stored in shell history):"
  echo "      read -rs PW && printf '%s' \"\$PW\" | sudo -u $SERVICE_USER $NODE_BIN dist-server/cli.mjs create-hod \\"
  echo "        --email <hod email> --name \"<name>\" --department-code <CODE> --department-name \"<department>\"; unset PW"
fi

# ---------------------------------------------------------------- 9. Doctor and start
bold "9/9  Readiness"
as_service "$NODE_BIN" dist-server/cli.mjs doctor --production || note "Fix the FAIL items above before going live."
if [ "$START" = 1 ] && ask "Start cobot-mentor now?"; then
  priv systemctl restart cobot-mentor
  for _ in $(seq 1 30); do curl -fsS http://127.0.0.1:8787/api/meta/ready >/dev/null 2>&1 && break; sleep 1; done
  curl -fsS http://127.0.0.1:8787/api/meta/ready && echo || die "COBOT did not become ready; see: journalctl -u cobot-mentor -n 100"
fi

bold "Next steps (not done by this script)"
cat <<EOT
  - Reverse proxy + HTTPS: deploy/Caddyfile or deploy/nginx.conf (docs/DEPLOYMENT.md section 5), with university approval.
  - Firewall (review first): sudo ufw allow 22/tcp; sudo ufw allow 80,443/tcp; sudo ufw deny 8787/tcp; sudo ufw deny 11434/tcp
  - Real-model checks: npm run smoke:ollama && npm run acceptance:ollama
  - Start: sudo systemctl start cobot-mentor   Logs: journalctl -u cobot-mentor -f
EOT
