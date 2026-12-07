# Workstation quickstart (Ubuntu + systemd)

This is the shortest safe path from a fresh clone to a running COBOT Mentor on the university Ubuntu workstation. Ollama
must already be installed there. Native systemd is the default; Docker Compose is an alternative (see
[DEPLOYMENT.md](DEPLOYMENT.md#docker-compose-alternative)).

**Status: these steps have been prepared and checked for syntax only.** They have not been run on Linux yet. Record what
happens when you follow them, and treat the first run as the validation.

No step below downloads a model, changes the firewall, or installs a system package without telling you first. Use your
own values wherever you see `<…>`. Never commit them.

---

### 1. Check the prerequisites

```bash
node --version          # v24.7 or newer, installed system-wide (e.g. /usr/bin/node), NOT under /home (nvm)
npm --version
git --version
sqlite3 --version       # optional, handy for inspection
```

If Node is missing or too old, install a system-wide build yourself (for example the NodeSource packages for Node 24+).
The installer refuses a Node binary under `/home` because the hardened service cannot read home directories.

### 2. Make sure Ollama listens on loopback only

```bash
ss -ltnp | grep 11434            # must show 127.0.0.1:11434 — never 0.0.0.0:11434 or [::]:11434
curl -s http://127.0.0.1:11434/api/version
```

If it shows `0.0.0.0` or `*`, follow [DEPLOYMENT.md §2](DEPLOYMENT.md#2-keep-ollama-private) before continuing. The
installer stops if Ollama is exposed.

### 3. See which models are installed (do not pull any)

```bash
ollama list
```

Write down the exact tag for the mentor model, and for the assessment model (this can be the same tag). COBOT never
downloads models. If nothing suitable is installed, stop and agree on a model with the workstation owner first.

### 4. Clone the repository to /opt

```bash
sudo mkdir -p /opt/cobot-mentor && sudo chown "$USER": /opt/cobot-mentor
git clone <repository-url> /opt/cobot-mentor
cd /opt/cobot-mentor              # every later command runs from HERE (the folder that contains package.json)
```

### 5. Preview the installer, then run it

```bash
deploy/install.sh --dry-run --origin https://<host-name-users-open> \
  --mentor-model <tag> --assessment-model <tag>
deploy/install.sh --origin https://<host-name-users-open> \
  --mentor-model <tag> --assessment-model <tag>
```

The installer runs as your normal user and asks before every `sudo` step. It does the following:

* runs `npm ci` and `npm run build`;
* creates the `cobot` system user;
* writes `.env` only if it does not exist yet, with `APP_ENV=production`, a random `SESSION_SECRET`, `TRUST_PROXY=true` and
  your models, readable only by you and the service group;
* applies database migrations as `cobot`;
* installs `cobot-mentor.service` and the nightly `cobot-backup.timer`;
* runs the deployment doctor (`node dist-server/cli.mjs doctor --production`) as `cobot`.

It is safe to re-run. It never overwrites an existing `.env`, or a systemd unit that differs from the one it would write,
unless you pass `--replace-units`.

### 6. Review the configuration

```bash
sudoedit /opt/cobot-mentor/.env   # check PUBLIC_ORIGIN, OLLAMA_* models, OLLAMA_NUM_CTX and OLLAMA_MAX_CONCURRENCY
```

Keep `HOST=127.0.0.1`, `OLLAMA_BASE_URL=http://127.0.0.1:11434` and `ALLOWED_DEV_ORIGINS` empty. Do not set
`DEMO_PASSWORD`. Match `OLLAMA_MAX_CONCURRENCY` to the `OLLAMA_NUM_PARALLEL` setting of the Ollama service and to the GPU
memory available.

### 7. Run the deployment doctor

```bash
sudo -u cobot node dist-server/cli.mjs doctor --production
```

Every line must be PASS or WARN, and each FAIL tells you how to fix it. `node dist-server/cli.mjs models` lists the installed models and
whether the configured ones exist.

### 8. Run the real-model acceptance suite

```bash
npm run acceptance:ollama
```

This uses the real models against a temporary, synthetic database and never touches `data/cobot.db`. It writes
`reports/acceptance-<time>.json` and `.md`. Read the Markdown report: a `pass_with_warnings` verdict needs a human look at
each warning. If Ollama is unreachable the verdict is `not_run`, never `pass`.

### 9. Start the service

```bash
sudo systemctl start cobot-mentor
systemctl status cobot-mentor --no-pager
curl -fsS http://127.0.0.1:8787/api/meta/ready     # {"ready":true,...}
journalctl -u cobot-mentor -n 50 --no-pager        # "server started", then "mentor model server" state=ready
```

### 10. Create the first head of department

```bash
cd /opt/cobot-mentor
read -rs PW && printf '%s' "$PW" | sudo -u cobot node dist-server/cli.mjs create-hod \
  --email <hod-email> --name "<Full Name>" --department-code <CODE> --department-name "<Department>"; unset PW
```

The password is read from standard input and needs at least 12 characters. There are no default production accounts. The
HOD creates faculty and student accounts in the app.

### 11. Put HTTPS in front

Install Caddy or nginx yourself, then adapt `deploy/Caddyfile` or `deploy/nginx.conf` to your host name and certificate.
Only the reverse proxy should be reachable from the network:

```bash
ss -ltnp | grep -E ':8787|:11434'   # both must be 127.0.0.1 only
```

Firewall changes are yours to make. [DEPLOYMENT.md](DEPLOYMENT.md#firewall) has suggested `ufw` rules; the scripts never
apply them. Open `https://<host-name>` and sign in as the HOD.

### 12. Confirm backups, then rehearse a restore

```bash
systemctl list-timers cobot-backup.timer
sudo systemctl start cobot-backup.service && ls -l data/backups/
sudo -u cobot node dist-server/cli.mjs verify
```

Copy `data/backups/` off the machine regularly, and rehearse a restore on a copy (see [DEPLOYMENT.md §7](DEPLOYMENT.md#7-backups)).

---

## Updating and rolling back

```bash
deploy/update.sh <tag-or-commit>     # clean tree required; verified backup → checkout → npm ci → build → restart → ready check
deploy/rollback.sh                   # previous release, current database
deploy/rollback.sh --restore-db      # previous release AND the pre-upgrade backup (asks first; later data is lost)
```

## Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| `npm error ENOENT … package.json` | You ran npm from the wrong folder (e.g. the parent directory). `cd /opt/cobot-mentor` (Windows: `cd D:\ment\COBOT-Mentor`) and run it again. |
| Installer: "Node.js is installed under a home directory" | nvm installs Node under `/home`. Install a system-wide Node 24.7+ and re-run. |
| Installer: "Ollama is listening on a public interface" | Bind Ollama to `127.0.0.1` (DEPLOYMENT.md §2), restart it and re-run. |
| Service exits at start with `"msg":"configuration"` errors in the journal | Each line names one problem: weak/placeholder `SESSION_SECRET`, non-https `PUBLIC_ORIGIN`, demo accounts present, `DEMO_PASSWORD`/`ALLOWED_DEV_ORIGINS` set, or a non-loopback `HOST`. Fix `.env` and restart. |
| `/api/meta/ready` returns 503 | Pending migrations or the database cannot be opened. Run `sudo -u cobot node dist-server/cli.mjs migrate`, then check `journalctl -u cobot-mentor`. |
| Students see "COBOT is offline" | Ollama is down, the model tag is wrong, or `OLLAMA_BASE_URL` is not private. Run `node dist-server/cli.mjs models` and `node dist-server/cli.mjs doctor`. |
| Every form submission fails with 403 | `PUBLIC_ORIGIN` does not match the exact https URL in the browser (scheme, host, port). |
| All users share one rate limit / audit IP | `TRUST_PROXY=true` is missing, or the proxy does not set `X-Real-IP`. |
| Mentor replies time out behind the proxy | Raise the proxy read timeout above `OLLAMA_TIMEOUT_MS` plus the queue wait (default config: 180 s). |
| Assessment jobs pile up as failed | HOD → Command → "Assessment processing" shows the failures. Check the assessment model with `node dist-server/cli.mjs models`, then use "Retry now". |
| Permission denied on `data/` | `sudo chown -R cobot:cobot /opt/cobot-mentor/data`. |
