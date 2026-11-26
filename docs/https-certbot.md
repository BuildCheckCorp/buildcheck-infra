# HTTPS in production: Let's Encrypt with certbot

In development nginx generates a self-signed certificate on first start
(`nginx/10-selfsigned-cert.sh`). For a public server replace it with a free
Let's Encrypt certificate. The steps assume the stack is installed in
`/opt/buildcheck/buildcheck-infra` and the domain is `buildcheck.example.ru`.

## Prerequisites

- A DNS `A` record of the domain points to the server.
- Ports 80 and 443 are open in the firewall (`ufw allow 80,443/tcp`).
- `.env` contains `SERVER_NAME=buildcheck.example.ru` and the stack is running
  (`docker compose up -d`). nginx already serves `/.well-known/acme-challenge/`
  from the `certbot-www` folder over plain HTTP.

## 1. Obtain the certificate

certbot runs as a one-off container and proves domain ownership through the
webroot that nginx serves:

```bash
cd /opt/buildcheck/buildcheck-infra
mkdir -p letsencrypt

docker run --rm \
  -v "$PWD/certbot-www:/var/www/certbot" \
  -v "$PWD/letsencrypt:/etc/letsencrypt" \
  certbot/certbot certonly --webroot -w /var/www/certbot \
  -d buildcheck.example.ru \
  --email admin@example.ru --agree-tos --no-eff-email
```

## 2. Install it into nginx

nginx reads `fullchain.pem` and `privkey.pem` from the `certs` volume. Copy the
issued files there and reload:

```bash
docker compose cp letsencrypt/live/buildcheck.example.ru/fullchain.pem nginx:/etc/nginx/certs/fullchain.pem
docker compose cp letsencrypt/live/buildcheck.example.ru/privkey.pem   nginx:/etc/nginx/certs/privkey.pem
docker compose exec nginx nginx -s reload
```

`docker compose cp` follows the symlinks in `live/`. The start-up script keeps
existing certificate files, so they survive container restarts and image rebuilds.

Check: `curl -sI https://buildcheck.example.ru/api/health` must answer `200`
without `-k`, and <https://www.ssllabs.com/ssltest/> should report grade A.

## 3. Renew automatically

Let's Encrypt certificates live 90 days. Save this as
`/opt/buildcheck/buildcheck-infra/renew-cert.sh` (`chmod +x`):

```bash
#!/bin/sh
set -eu
cd /opt/buildcheck/buildcheck-infra
DOMAIN=buildcheck.example.ru

docker run --rm \
  -v "$PWD/certbot-www:/var/www/certbot" \
  -v "$PWD/letsencrypt:/etc/letsencrypt" \
  certbot/certbot renew --webroot -w /var/www/certbot --quiet

docker compose cp "letsencrypt/live/$DOMAIN/fullchain.pem" nginx:/etc/nginx/certs/fullchain.pem
docker compose cp "letsencrypt/live/$DOMAIN/privkey.pem"   nginx:/etc/nginx/certs/privkey.pem
docker compose exec -T nginx nginx -s reload
```

and add it to root's crontab (`sudo crontab -e`), twice a week at night:

```cron
17 4 * * 1,4 /opt/buildcheck/buildcheck-infra/renew-cert.sh >> /var/log/buildcheck-cert.log 2>&1
```

`certbot renew` does nothing until the certificate is within 30 days of expiry.

## Notes

- `letsencrypt/` holds the account and private keys: keep it out of git (it is
  in `.gitignore`) and include it in server backups.
- After switching to a real certificate set `CORS_ORIGINS` in `.env` to the real
  origin (`https://buildcheck.example.ru,app://buildcheck`).
- HSTS (`Strict-Transport-Security`) is already sent by `nginx.conf`.
