# buildcheck-infra

Infrastructure of **BuildCheck** — a PC configurator for the Russian market that checks
part compatibility and compares prices from DNS, Citilink and Regard.

This repository holds what ties the system together: the Docker Compose stack, nginx,
backups, end-to-end tests and the project-wide documentation.

| Repository | What it is |
|---|---|
| `buildcheck-backend` | FastAPI REST API, compatibility engine, store parsers, seed catalogue |
| `buildcheck-frontend` | React + TypeScript + Vite web UI |
| `buildcheck-desktop` | Electron client for Windows (same UI, same API) |
| `buildcheck-infra` | this repository |

## Contents

```
docker-compose.yml        postgres, backup, backend, parser-worker, nginx (+ e2e profile)
nginx/nginx.conf          static frontend, /api proxy, HTTP -> HTTPS
nginx/locations.conf      locations shared by the HTTPS and the tunnel server
nginx/security-headers.conf   HSTS, CSP and the other security headers
nginx/10-selfsigned-cert.sh   creates a development certificate on first start
certbot-www/              webroot for Let's Encrypt (served at /.well-known/acme-challenge/)
backup.sh                 pg_dump with 7-day rotation, run daily by the backup service
e2e/                      Playwright end-to-end tests
docs/openapi.json         API contract exported from the backend (frontend types are generated from it)
docs/screenshots/         screenshots of the UI
docs/Руководство_администратора_BuildCheck.docx   administrator's guide to the admin panel «Управление» (Russian, Word)
docs/1_…4_*.docx          project documents: concept, structure, functional spec, test specs and scenarios (Russian, Word)
docs/diagrams/            class diagram BuildCheck_общая: PlantUML source (+ style.iuml it includes), SVG and PNG renders
```

## Quick start

Requirements: Docker with Compose v2. Nothing else.

Clone the four repositories **side by side** in one parent folder (the compose file
builds the images from `../buildcheck-backend` and `../buildcheck-frontend`):

```bash
mkdir buildcheck && cd buildcheck
git clone <url>/buildcheck-backend
git clone <url>/buildcheck-frontend
git clone <url>/buildcheck-desktop
git clone <url>/buildcheck-infra

cd buildcheck-infra
docker compose up --build
```

Open <https://localhost>. The development certificate is self-signed, so the browser
shows a warning once — accept it.

The first start applies database migrations, creates the administrator and loads the
demo catalogue (82 components with demo prices from three stores, 5 reference builds).
No `.env` file is needed for local development.

| | |
|---|---|
| Web UI | <https://localhost> |
| API docs (Swagger) | <https://localhost/api/docs> |
| Health check | <https://localhost/api/health> |
| Administrator | `admin@buildcheck.example.com` / `admin12345` (development default) |
| Reference builds | `https://localhost/b/demo-ok-am5-gaming`, `…/demo-ok-intel-arrow-lake`, `…/demo-bad-platform-mix`, `…/demo-bad-sff-overflow`, `…/demo-bad-power-and-storage` |

If ports 80/443 are busy, set `HTTP_PORT` / `HTTPS_PORT` in `.env`.

Stop: `docker compose down`. Stop and erase all data: `docker compose down -v`.

## Configuration

Copy `.env.example` to `.env` and edit. Every variable has a development default in
`docker-compose.yml`.

| Variable | Default | Meaning |
|---|---|---|
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | `buildcheck` | database credentials |
| `ENVIRONMENT` | `development` | `production` makes the backend refuse to start while `JWT_SECRET` or `ADMIN_PASSWORD` keep development values |
| `JWT_SECRET` | dev value | signing key for tokens — **must be changed** |
| `ACCESS_TOKEN_TTL_MINUTES` / `REFRESH_TOKEN_TTL_DAYS` | `15` / `30` | token lifetimes |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | dev values | administrator created on first start — **must be changed** |
| `AUTH_RATE_LIMIT_PER_MINUTE` | `20` | login / registration / refresh attempts per client address per minute (`0` = off) |
| `CORS_ORIGINS` | `https://localhost,http://localhost:5173,app://buildcheck` | origins allowed to call the API (`app://buildcheck` is the desktop client) |
| `SEED_ON_START` | `true` | load the demo catalogue (never overwrites real prices) |
| `PARSER_RESPECT_ROBOTS` | `false` | obey robots.txt of the stores (off by default: they close search pages, e.g. Regard `Disallow: *?search=*`) |
| `PARSER_DELAY_SECONDS` | `3` | minimum pause between requests to one site |
| `PARSER_MAX_PAGES_PER_RUN` | `0` | page budget of one store update; `0` = no limit (every night the whole catalogue is priced) |
| `PARSER_USE_BROWSER` | `true` | render JS-driven stores in a browser (Obscura); off = plain HTTP |
| `PARSER_OBSCURA_PATH` | `obscura` | Obscura binary the parser starts for each run (shipped in the image) |
| `PARSER_CDP_URL` | empty | connect to an already running Obscura over CDP instead of starting one |
| `PARSER_USER_AGENT` | empty | override the User-Agent |
| `PARSER_SCHEDULE_HOUR` / `_MINUTE` / `PARSER_TIMEZONE` | `4` / `0` / `Europe/Moscow` | daily price update time |
| `PARSER_SNAPSHOT_DIR` | `/data/snapshots` | unexpected store responses saved as HTML (volume shared by backend and parser-worker, shown in the admin panel); empty = off |
| `BACKUP_TIME` / `BACKUP_TZ` / `BACKUP_RETENTION_DAYS` | `03:30` / `Europe/Moscow` / `7` | daily database dump (see [Backups](#backups)) |
| `SERVER_NAME` | `localhost` | name in the self-signed certificate |
| `HTTP_PORT` / `HTTPS_PORT` | `80` / `443` | published ports |
| `TUNNEL_PORT` | `8080` | plain HTTP on 127.0.0.1 for a TLS-terminating tunnel (`tuna http 8080`) |

## Tests

```bash
# Backend: pytest in a container with a throwaway PostgreSQL
cd ../buildcheck-backend
docker compose -f docker-compose.test.yml run --rm --build tests
docker compose -f docker-compose.test.yml down -v

# Frontend: vitest
cd ../buildcheck-frontend
docker run --rm -v "$PWD":/app -w /app node:22-alpine sh -c "npm ci && npm test"

# End-to-end: Playwright (Chromium + Firefox) against the running stack
cd ../buildcheck-infra
docker compose up --build -d --wait
docker compose --profile e2e run --rm e2e
```

The e2e scenarios: register → assemble a build with a conflict → fix it → save → open the
public link without logging in (`build-flow`); the same screens with the keyboard only
(`keyboard`); configurator load ≤ 4 s and a compatibility check ≤ 1 s (`performance`).
`screenshots` captures the documentation screenshots and runs only with `SCREENSHOTS=1`.
The HTML report is written to `e2e/playwright-report/`. The tests register users, so they
write into the stack's database.

## Updating prices

The `parser-worker` container updates prices every day at 04:00 Moscow time. Each run
searches the whole catalogue in each store, one search per component; the three stores
run in parallel, and a store that is still busy is not started twice. With 3 s between
requests a run takes roughly 1–3.5 hours per store (DNS and Citilink render every page
in a browser); Regard answers HTTP 429 now and then, the parser slows down and its run
can take up to about 8 hours. An administrator can start an update for all stores or one
store from the admin panel (**Управление → Обновление цен**) and read the run journal
with errors there.

From the command line:

```bash
docker compose exec parser-worker python -m parsers.run citilink   # or dns, regard, all
```

**DNS** answers automated clients with an anti-bot challenge; the parser passes it with
the Obscura browser and its stealth evasions, so DNS prices come with the nightly update
like the others. If DNS starts blocking it, the run is recorded as failed and the last
prices stay; then prices can be collected on your own computer with
`buildcheck-backend/scripts/dns_collect.py` (a visible browser window, see the backend
README, "DNS prices") and loaded from a file.

**Prices from a file** — the collector's CSV or a price list received legitimately (from
the store, a licensed data provider, or typed by hand). Upload it in **Управление →
Обновление цен → Загрузка цен из файла**, or from the command line:

```bash
docker compose cp prices.csv parser-worker:/tmp/prices.csv
docker compose exec parser-worker python -m parsers.feed dns /tmp/prices.csv
```

Accepted: a YML feed (`<offer>` with `vendorCode`, `price`, `url`, `available`) or a CSV
with a header row — columns `артикул`/`mpn`, `бренд`, `модель`, `название`, `цена`
(required), `наличие`, `ссылка`, `состояние` (English names `mpn`, `brand`, `model`,
`title`, `price`, `in_stock`, `url`, `condition` work too). Example:
`buildcheck-backend/seed/examples/price-import-example.csv`. Rows are matched with the
catalogue by part number, then by brand + model; only new items are accepted (a used or
markdown item is skipped as «товар не новый», as for every store). Every unusable row is
listed in the run journal.

A failure of one store's parser does not affect the others; the site keeps showing the
last saved prices. The status of each store's last run is in the admin panel
(**Управление → Обновление цен → Магазины**); unexpected store responses (429, captcha,
anti-bot page) are kept there as HTML under «Неожиданные ответы магазинов».

## Backups

The `backup` service of the compose stack (image `postgres:16-alpine`, started by
`docker compose up` with everything else) runs `backup.sh daily`: every day at 03:30
Moscow time it dumps the database into `./backups/buildcheck-<timestamp>.sql.gz` (plain SQL,
gzip) and deletes dumps older than 7 days. No cron is needed, on Linux and on Windows alike.

| Variable | Default | Meaning |
|---|---|---|
| `BACKUP_TIME` | `03:30` | time of the daily dump (`HH:MM`) |
| `BACKUP_TZ` | `Europe/Moscow` | time zone of `BACKUP_TIME` |
| `BACKUP_RETENTION_DAYS` | `7` | dumps older than this are deleted |

A dump is only kept when it is complete (pg_dump's end marker is checked); a failed one is
reported in the log and the next day's runs as usual.

```bash
docker compose logs backup                       # "backup ok: ..." / "backup FAILED: ..."
docker compose exec backup sh /backup/backup.sh  # a dump right now
./backup.sh                                      # the same from the host (needs docker compose)
```

On Linux the files written by the service belong to root (mode 600): read them with
`sudo`, or restore through the service as below.

Restore (the dump drops and recreates the tables; stop the services that write first):

```bash
docker compose stop backend parser-worker
docker compose exec -T backup sh -c \
  'gunzip -c /backups/buildcheck-20261127-033000.sql.gz | psql'
docker compose start backend parser-worker
```

From the host, without the `backup` service:
`gunzip -c backups/<file>.sql.gz | docker compose exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'`.

Copy the `backups/` folder off the server regularly (rsync, object storage): a backup
that lives only on the same disk does not protect against losing the server.

## Deployment on a Linux VPS (Russia)

Tested layout: Ubuntu 22.04/24.04 or Debian 12, 2 vCPU, 4 GB RAM, 20 GB disk (the Obscura
browser in the parser worker is the main memory consumer). Personal data (e-mail addresses) is
stored in PostgreSQL on this server, so pick a provider with data centres in Russia
(152-FZ localisation requirement).

1. **Server basics**

   ```bash
   sudo apt update && sudo apt -y upgrade
   sudo apt -y install git ufw
   sudo ufw allow OpenSSH && sudo ufw allow 80,443/tcp && sudo ufw enable
   curl -fsSL https://get.docker.com | sudo sh
   sudo usermod -aG docker $USER   # log out and in again
   ```

2. **Code**

   ```bash
   sudo mkdir -p /opt/buildcheck && sudo chown $USER /opt/buildcheck && cd /opt/buildcheck
   git clone <url>/buildcheck-backend
   git clone <url>/buildcheck-frontend
   git clone <url>/buildcheck-infra
   ```

3. **Secrets**

   ```bash
   cd buildcheck-infra && cp .env.example .env && chmod 600 .env
   python3 -c "import secrets; print(secrets.token_urlsafe(48))"   # -> JWT_SECRET
   ```

   Set in `.env`: `POSTGRES_PASSWORD`, `JWT_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`,
   `SERVER_NAME=<your domain>`, `CORS_ORIGINS=https://<your domain>,app://buildcheck`.
   Set `SEED_ON_START=false` if you do not want the demo catalogue.

4. **Start**

   ```bash
   docker compose up --build -d
   docker compose ps          # all services up; those with a health check "healthy"
   curl -k https://localhost/api/health
   ```

5. **Real certificate** — replace the self-signed certificate with a Let's Encrypt one:
   run certbot with `--webroot -w /var/www/certbot` (nginx serves `certbot-www/` at
   `/.well-known/acme-challenge/`), copy `fullchain.pem` and `privkey.pem` into
   `nginx:/etc/nginx/certs/` and run `docker compose exec nginx nginx -s reload`.
   Renew by cron before the 90 days run out.

6. **Policy page** — fill in the operator details in the personal-data policy text
   (`buildcheck-frontend`, privacy page) before opening the site to users.

**Update to a new version**

```bash
cd /opt/buildcheck
for r in buildcheck-backend buildcheck-frontend buildcheck-infra; do git -C $r pull; done
cd buildcheck-infra && docker compose exec backup sh /backup/backup.sh && docker compose up --build -d
```

Database migrations are applied automatically when the backend starts.

**Logs and diagnostics**

```bash
docker compose logs -f backend
docker compose logs -f parser-worker
docker compose exec postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
```

## Security notes

- HTTPS only (HTTP redirects), HSTS, `X-Content-Type-Options`, `X-Frame-Options`.
- Passwords are stored as argon2id hashes; tokens are short-lived JWTs with rotating
  refresh tokens.
- PostgreSQL is not published outside the compose network.
- No secrets in git: only `.env.example`. The development defaults in
  `docker-compose.yml` are for local use only.
