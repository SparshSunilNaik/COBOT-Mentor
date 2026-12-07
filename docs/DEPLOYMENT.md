# Deployment to the Ubuntu workstation (prepared, not executed)

For the step-by-step path, see [WORKSTATION_QUICKSTART.md](WORKSTATION_QUICKSTART.md). This page is the reference.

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

## 3. Install COBOT

### Native systemd (default)

Follow [WORKSTATION_QUICKSTART.md](WORKSTATION_QUICKSTART.md). In short: clone to `/opt/cobot-mentor`, then run
`deploy/install.sh --dry-run`, then `deploy/install.sh`. The installer:

* is idempotent and runs as your admin user. Every `sudo` step (creating the `cobot` user, ownership of `data/`, installing
  units) is shown and confirmed first, or covered by `--yes`;
* never installs packages, never touches the firewall, never pulls models, never overwrites an existing `.env`, and never
  replaces a differing unit without `--replace-units`;
* refuses to run as root, on non-Linux, with Node or the repository under `/home`, or while Ollama listens on all
  interfaces;
* writes `.env` (mode 640, group `cobot`) with `APP_ENV=production`, a random secret, `TRUST_PROXY=true`, your origin and
  your models.

Units live in `deploy/systemd/`:

| Unit | Purpose |
|---|---|
| `cobot-mentor.service` | Runs `migrate`, then the server, as `cobot` with `ProtectSystem=strict`, `ProtectHome`, `NoNewPrivileges`, an empty capability set and only `data/` writable. `Restart=on-failure`, `TimeoutStopSec=30` (graceful shutdown: stop accepting requests, stop the assessment worker, close the database). Enabled at boot. |
| `cobot-backup.service` + `.timer` | Verified nightly backup at 02:15 (`Persistent=true` catches up after downtime). |

Note: systemd's `EnvironmentFile=` (`.env`) is read after `Environment=` lines, so the values in `.env` win. That is why
the installer writes `TRUST_PROXY=true` into `.env`.

### Docker Compose (alternative)

Requirements: Docker Engine with the Compose plugin on Linux.

**Networking.** `docker-compose.yml` uses `network_mode: host`, and that is deliberate. The container reaches Ollama on
the host's `127.0.0.1:11434`, and the app listens on `127.0.0.1:8787` only. Nothing is published. The alternative, a bridge
network with a published port and `host.docker.internal`, would force Ollama to listen on the Docker bridge interface. Only
the reverse proxy on the host is reachable from the network.

```bash
cp .env.example .env && chmod 600 .env       # set SESSION_SECRET, PUBLIC_ORIGIN, OLLAMA_* models
mkdir -p data && sudo chown 1000:1000 data
docker compose up -d --build
docker compose logs -f cobot                 # "server started", then "mentor model server" state=ready
curl -fsS http://127.0.0.1:8787/api/meta/ready
deploy/container-smoke.sh                    # readiness, container→Ollama reachability, doctor inside the container
```

The container entrypoint runs `migrate` (backing up first when migrations are pending) and then starts the server. The
container hardening is:

* it runs as a non-root user with a read-only root filesystem;
* it has no capabilities and `no-new-privileges`;
* only `./data` is writable;
* its health check calls `/api/meta/health`, which does not depend on Ollama.

Docker deployments use `COBOT_DEPLOY=docker` for `deploy/backup.sh` and `restore.sh`. They are detected automatically when
the container exists.

## Health and readiness

| Endpoint | Meaning |
|---|---|
| `GET /api/meta/health` | Liveness: the process answers and the database opens. Mentor availability is reported but does not fail the check. |
| `GET /api/meta/ready` | Readiness: the database answers and no migrations are pending, otherwise `503`. Used by `install.sh`, `update.sh` and `restore.sh`. |
| `node dist-server/cli.mjs doctor --production` | Full operator check (config, secret strength without printing it, file modes, disk, backups, demo accounts, first admin, models). |

## 4. First account

There are no default production credentials and demo seeding is refused in production.

```bash
# native
read -rs PW && printf '%s' "$PW" | sudo -u cobot node dist-server/cli.mjs create-hod \
  --email <hod email> --name "<name>" --department-code <CODE> --department-name "<department>"; unset PW
# docker
read -rs PW && printf '%s' "$PW" | docker compose exec -T cobot node dist-server/cli.mjs create-hod \
  --email <hod email> --name "<name>" --department-code <CODE> --department-name "<department>"; unset PW
```

The password is read from stdin (never from the command line or the repository) and must be at least 12 characters.

The HOD then creates faculty and student accounts in the app.

## 5. Reverse proxy and HTTPS

* **Caddy** (`deploy/Caddyfile`): automatic certificates when the host name resolves publicly and ports 80/443 are reachable;
  for a campus-only name use the university certificate (`tls <cert> <key>`).
* **nginx** (`deploy/nginx.conf`): certificates from the university or certbot.

Both configs overwrite `X-Real-IP` (COBOT trusts it because `TRUST_PROXY=true`, which is only accepted while COBOT binds to loopback), limit request bodies to 1 MB and
set a 180 s upstream read timeout (mentor replies can take up to `OLLAMA_TIMEOUT_MS` plus queue time). `PUBLIC_ORIGIN` must
equal the https URL users open, or every form submission is rejected by the CSRF origin check.

## Firewall

The scripts never change firewall rules. Review these and apply them yourself:

```bash
sudo ufw allow 22/tcp            # better: restrict to the admin network, e.g. from <admin-subnet> to any port 22
sudo ufw allow 80,443/tcp        # reverse proxy only
sudo ufw deny 8787/tcp           # COBOT (already loopback-only; defence in depth)
sudo ufw deny 11434/tcp          # Ollama (already loopback-only; defence in depth)
sudo ufw enable
ss -ltnp                         # only the proxy (and sshd) on 0.0.0.0 / [::]
```

Note: Docker-published ports bypass `ufw`. The Compose file publishes none, because it uses host networking.

## 6. Logs

* **App:** JSON lines to stdout and stderr, read with `journalctl -u cobot-mentor` (native) or `docker compose logs cobot`
  (Docker; rotated at 5 × 10 MB). Message content, passwords and tokens are never logged.
* **Journal retention:** set limits in `/etc/systemd/journald.conf`, for example `SystemMaxUse=1G` and `MaxRetentionSec=3month`,
  then `sudo systemctl restart systemd-journald`.
* **Proxy:** `/var/log/caddy/cobot-access.log` (Caddy rolls it itself) or `/var/log/nginx/cobot-*.log`, which the stock
  `logrotate` config for nginx covers.
* **Security events:** the HOD audit view (`/command/audit`), stored in the database and included in backups.

## 7. Backups

| | Policy |
|---|---|
| Frequency | Nightly at 02:15 (`cobot-backup.timer`), plus automatic backups before every migration and every update, and a safety copy before every restore. |
| Retention | The newest `BACKUP_KEEP` (default 30) per label (`nightly`, `pre-migrate`, `pre-upgrade`, `pre-restore`, …), so about a month of nightly backups. |
| Storage | `data/backups/` on the workstation (same disk: protects against mistakes, not disk loss). Copy it **off the machine** at least weekly, for example with `rsync -a data/backups/ <backup-host>:/srv/cobot-backups/` to a university file server with its own retention. The backups contain student records, so the destination must be access-controlled. |
| Verification | Every backup is checked (`integrity_check`, foreign keys, row counts) before it is kept; a failed check deletes it and exits non-zero. |

```bash
deploy/backup.sh nightly                                       # manual run (same as the timer)
deploy/restore.sh data/backups/cobot-nightly-<timestamp>.db   # stops the app, verifies, keeps a pre-restore copy, starts, waits for ready
```

**Restore drill (quarterly).** Restore into a scratch file, never the live database:

```bash
sudo -u cobot env DATABASE_PATH=/tmp/cobot-drill.db node dist-server/cli.mjs restore data/backups/cobot-nightly-<timestamp>.db
sudo -u cobot env DATABASE_PATH=/tmp/cobot-drill.db node dist-server/cli.mjs verify && sudo rm /tmp/cobot-drill.db*
```

The automated acceptance test `tests/api/operations.test.ts` checks the following on isolated temporary databases:

* backup → damage → restore preserves every table byte for byte;
* the migration ledger survives, and password hashes still verify;
* a pending assessment job is processed after the restore;
* corrupt files are refused.

## 8. Upgrades and migrations

```bash
# native
deploy/update.sh <release tag>   # clean tree required → pre-upgrade backup → checkout → npm ci → build → restart → ready check
# docker
deploy/backup.sh pre-upgrade && git fetch && git checkout <release tag> && docker compose up -d --build
curl -fsS http://127.0.0.1:8787/api/meta/ready
```

`update.sh` records the previous commit in `.cobot-previous-ref` and prints the exact rollback command if anything fails.

## 9. Rollback

Migrations are forward-only. If a release applied a migration, roll back the code and the database together:

```bash
deploy/rollback.sh                    # previous code, keep the database (release had no migration)
deploy/rollback.sh --restore-db       # previous code + newest pre-upgrade backup (asks first; data written since is lost)
deploy/rollback.sh <ref> <backup.db>  # explicit
```

Docker: run `docker compose down`, `git checkout <previous tag>`, then `deploy/restore.sh <backup>` if needed, then
`docker compose up -d --build`.

## 10. Pre-production checklist

1. Institution approves the privacy notice; students are informed that mentorship conversations are part of their academic
   record and can be reviewed by their mentor and HOD.
2. Ollama listens on loopback only (`ss -ltnp`), ports 11434 and 8787 are denied in the firewall.
3. `npm run acceptance:ollama` on the workstation with the chosen models gives `pass` (or reviewed `pass_with_warnings`); keep the report.
4. `APP_ENV=production`, strong `SESSION_SECRET`, correct `PUBLIC_ORIGIN`, `ALLOWED_DEV_ORIGINS` empty; the server refuses to
   start otherwise.
5. No demo accounts; first HOD created with `create-hod`.
6. Nightly backup timer active, off-machine copy in place and a restore drill done.
7. `node dist-server/cli.mjs doctor --production` shows no FAIL.
