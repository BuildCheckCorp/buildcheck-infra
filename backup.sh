#!/bin/sh
# Daily PostgreSQL backup with 7-day rotation.
#
#   ./backup.sh                 # dump into ./backups, delete dumps older than 7 days
#   BACKUP_DIR=/var/backups/buildcheck RETENTION_DAYS=14 ./backup.sh
#
# Cron (every day at 03:30, see README "Backups"):
#   30 3 * * * cd /opt/buildcheck/buildcheck-infra && ./backup.sh >> /var/log/buildcheck-backup.log 2>&1
#
# Restore:
#   gunzip -c backups/buildcheck-YYYYmmdd-HHMMSS.sql.gz | \
#     docker compose exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
set -eu

cd "$(dirname "$0")"

BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${RETENTION_DAYS:-7}"
STAMP="$(date +%Y%m%d-%H%M%S)"
TARGET="$BACKUP_DIR/buildcheck-$STAMP.sql.gz"
TMP="$TARGET.partial"

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR" 2>/dev/null || true

# pg_dump runs inside the postgres container with the credentials it was started with,
# so no password ever appears on the command line or in this script.
if ! docker compose exec -T postgres sh -c \
    'pg_dump --clean --if-exists --no-owner -U "$POSTGRES_USER" -d "$POSTGRES_DB"' | gzip -9 > "$TMP"; then
    rm -f "$TMP"
    echo "$(date -Iseconds) backup FAILED: pg_dump returned an error" >&2
    exit 1
fi

# An empty or truncated archive must never replace a good backup. POSIX sh has no
# `pipefail`, so the check above only sees gzip's exit status: a pg_dump that died
# half-way still yields a valid gzip file. pg_dump writes a completion marker as
# its very last lines - require it.
if ! gzip -t "$TMP" 2>/dev/null ||
    ! gzip -dc "$TMP" | tail -n 5 | grep -q 'PostgreSQL database dump complete'; then
    rm -f "$TMP"
    echo "$(date -Iseconds) backup FAILED: dump is empty, truncated or corrupted" >&2
    exit 1
fi

mv "$TMP" "$TARGET"
chmod 600 "$TARGET" 2>/dev/null || true

# Rotation: keep the last RETENTION_DAYS days.
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'buildcheck-*.sql.gz' -mtime "+$RETENTION_DAYS" -exec rm -f {} +
find "$BACKUP_DIR" -maxdepth 1 -type f -name '*.partial' -mtime +1 -exec rm -f {} +

echo "$(date -Iseconds) backup ok: $TARGET ($(du -h "$TARGET" | cut -f1)), kept: $(find "$BACKUP_DIR" -maxdepth 1 -name 'buildcheck-*.sql.gz' | wc -l)"
