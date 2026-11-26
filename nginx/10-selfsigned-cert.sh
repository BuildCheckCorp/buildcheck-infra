#!/bin/sh
# Runs inside the nginx container before nginx starts (docker-entrypoint.d).
# Creates a self-signed certificate if none is present, so HTTPS works out of
# the box in development. Real certificates placed in the volume are kept.
set -e

CERT_DIR=/etc/nginx/certs
NAME="${SERVER_NAME:-localhost}"

if [ -s "$CERT_DIR/fullchain.pem" ] && [ -s "$CERT_DIR/privkey.pem" ]; then
    echo "[cert] certificate found, keeping it"
    exit 0
fi

echo "[cert] generating self-signed certificate for $NAME"
mkdir -p "$CERT_DIR"
openssl req -x509 -nodes -newkey rsa:2048 -days 825 \
    -keyout "$CERT_DIR/privkey.pem" \
    -out "$CERT_DIR/fullchain.pem" \
    -subj "/CN=$NAME" \
    -addext "subjectAltName=DNS:$NAME,DNS:localhost,IP:127.0.0.1" >/dev/null 2>&1
chmod 600 "$CERT_DIR/privkey.pem"
