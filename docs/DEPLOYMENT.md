# Deployment to the Ubuntu workstation (prepared, not executed)

Nothing in this repository deploys anything. These are the steps for when deployment is approved. No workstation address,
user name or credential is stored in the repository; use your own values where `<…>` appears.

## 1. Target layout

```
Internet / campus network ──HTTPS 443──► Caddy or nginx (host)  ──http──► 127.0.0.1:8787  COBOT (Docker or systemd)
                                                                                 │
                                                                                 └──► 127.0.0.1:11434  Ollama (existing)
Firewall: allow 22 (admin, restricted), 80/443. Deny 8787 and 11434 from all interfaces.
```

## 2. Keep Ollama private

Ollama has no authentication. It must listen on loopback only.

```bash
sudo systemctl edit ollama          # add the two lines below
#   [Service]
#   Environment="OLLAMA_HOST=127.0.0.1:11434"
sudo systemctl restart ollama
ss -ltnp | grep 11434               # must show 127.0.0.1:11434, never 0.0.0.0 or [::]
sudo ufw deny 11434/tcp             # defence in depth
sudo ufw deny 8787/tcp
ollama list                         # note the exact model tags for OLLAMA_MENTOR_MODEL / OLLAMA_ASSESSMENT_MODEL
```

If Ollama runs on a different machine of the same private network, bind it to that machine's private address only and set
`OLLAMA_BASE_URL` to it; COBOT rejects public addresses.

**Development access from Windows** (no IP in the repository, nothing exposed):

```powershell
ssh -N -L 11434:127.0.0.1:11434 <user>@<workstation>
```

then keep `OLLAMA_BASE_URL=http://127.0.0.1:11434` in your local `.env`.

## 3. Install COBOT (Docker Compose)

Requirements: Docker Engine with the Compose plugin. Host networking (Linux) keeps both COBOT and Ollama on loopback.

```bash
sudo mkdir -p /opt/cobot-mentor && sudo chown "$USER" /opt/cobot-mentor
git clone <repository> /opt/cobot-mentor && cd /opt/cobot-mentor
cp .env.example .env && chmod 600 .env
#   APP_ENV=production
#   SESSION_SECRET=<node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))">
#   PUBLIC_ORIGIN=https://<host name users open>
#   OLLAMA_BASE_URL=http://127.0.0.1:11434
#   OLLAMA_MENTOR_MODEL=<tag from ollama list>
#   OLLAMA_ASSESSMENT_MODEL=<tag from ollama list>
#   (leave ALLOWED_DEV_ORIGINS empty)
mkdir -p data && sudo chown 1000:1000 data
docker compose up -d --build
docker compose logs -f cobot          # "server started", then "mentor model server" state=ready
curl -fsS http://127.0.0.1:8787/api/meta/health
```

The container entrypoint runs `migrate` (backing up first when there are pending migrations) and then the server. The
container runs as a non-root user with a read-only root filesystem, no capabilities and `no-new-privileges`; only `./data`
is writable. Its health check calls `/api/meta/health`, which does not depend on Ollama.

### Alternative: systemd without Docker

Node.js 24.7+ on the host, then follow the header of `deploy/cobot-mentor.service` (dedicated `cobot` user, `npm ci`,
`npm run build`, unit installed and enabled). The unit runs `migrate` before every start and is sandboxed
(`ProtectSystem=strict`, only `data/` writable).

## 4. First account

There are no default production credentials and demo seeding is refused in production.

```bash
read -rs PW && printf '%s' "$PW" | docker compose exec -T cobot node dist-server/cli.mjs create-hod \
  --email <hod email> --name "<name>" --department-code <CODE> --department-name "<department>"; unset PW
```

The password is read from stdin (never from the command line or the repository) and must be at least 12 characters.

The HOD then creates faculty and student accounts in the app.

## 5. Reverse proxy and HTTPS

* **Caddy** (`deploy/Caddyfile`): automatic certificates when the host name resolves publicly and ports 80/443 are reachable;
  for a campus-only name use the university certificate (`tls <cert> <key>`).
* **nginx** (`deploy/nginx.conf`): certificates from the university or certbot.

Both configs overwrite `X-Real-IP` (COBOT trusts it because `TRUST_PROXY=true` in Compose), limit request bodies to 1 MB and
set a 180 s upstream read timeout (mentor replies can take up to `OLLAMA_TIMEOUT_MS` plus queue time). `PUBLIC_ORIGIN` must
equal the https URL users open, or every form submission is rejected by the CSRF origin check.

## 6. Logs

* App: JSON lines to stdout/stderr → `docker compose logs cobot` (rotated: 5 × 10 MB) or `journalctl -u cobot-mentor`.
  Message content, passwords and tokens are never logged.
* Proxy: `/var/log/caddy/cobot-access.log` or `/var/log/nginx/cobot-*.log`.
* Security events: the HOD audit view (`/command/audit`), stored in the database.

## 7. Backups

```bash
deploy/backup.sh nightly                       # consistent online backup + integrity check → data/backups/
# cron, 02:15 nightly:
15 2 * * * /opt/cobot-mentor/deploy/backup.sh nightly >> /var/log/cobot-backup.log 2>&1
```

Copy `data/backups/` to another machine (for example rsync to a university file server). Restore:

```bash
deploy/restore.sh data/backups/cobot-nightly-<timestamp>.db     # stops the app, verifies, keeps a pre-restore copy, starts
```

## 8. Upgrades and migrations

```bash
cd /opt/cobot-mentor
deploy/backup.sh pre-upgrade
git fetch && git checkout <release tag>
docker compose up -d --build        # entrypoint: pre-migrate backup → migrate → start
docker compose exec cobot node dist-server/cli.mjs verify
curl -fsS http://127.0.0.1:8787/api/meta/health
```

## 9. Rollback

Migrations are forward-only, so code and data roll back together:

```bash
docker compose down
git checkout <previous tag>
deploy/restore.sh data/backups/cobot-pre-migrate-<timestamp>.db   # or the pre-upgrade backup
docker compose up -d --build
```

If the release had no migration, checking out the previous tag and rebuilding is enough.

## 10. Pre-production checklist

1. Institution approves the privacy notice; students are informed that mentorship conversations are part of their academic
   record and can be reviewed by their mentor and HOD.
2. Ollama listens on loopback only (`ss -ltnp`), ports 11434 and 8787 are denied in the firewall.
3. `npm run smoke:ollama` passes on the workstation with the chosen models (real inference).
4. `APP_ENV=production`, strong `SESSION_SECRET`, correct `PUBLIC_ORIGIN`, `ALLOWED_DEV_ORIGINS` empty; the server refuses to
   start otherwise.
5. No demo accounts; first HOD created with `create-hod`.
6. Nightly backup scheduled and a restore rehearsed.
