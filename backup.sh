#!/bin/sh
# PostgreSQL backup with 7-day rotation.
#
# Every day: the `backup` service of docker-compose.yml runs `backup.sh daily`, which
# makes a dump at BACKUP_TIME (03:30 by default, time zone TZ) and then waits for the
# next day. Nothing has to be added to cron.
#
# By hand:
#   docker compose exec backup sh /backup/backup.sh      # inside the backup service
#   ./backup.sh                                          # on the host (needs docker compose)
#   BACKUP_DIR=/var/backups/buildcheck RETENTION_DAYS=14 ./backup.sh
#
# Either way the dump lands in ./backups/buildcheck-YYYYmmdd-HHMMSS.sql.gz and dumps older
# than RETENTION_DAYS days are deleted. Restore: see README "Backups".
set -eu

SELF="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"
cd "$(dirname "$0")"

BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${RETENTION_DAYS:-7}"
BACKUP_TIME="${BACKUP_TIME:-03:30}"

# Seconds from now until the next BACKUP_TIME (HH:MM, local time).
seconds_until_next() {
    case "$BACKUP_TIME" in
        [0-1][0-9]:[0-5][0-9] | 2[0-3]:[0-5][0-9]) ;;
        *)
            echo "BACKUP_TIME must be HH:MM, got '$BACKUP_TIME'" >&2
            exit 1
            ;;
    esac
    # expr reads "08" as eight; $((08)) would be an invalid octal number.
    target=$(expr "${BACKUP_TIME%%:*}" \* 3600 + "${BACKUP_TIME#*:}" \* 60)
    now=$(expr "$(date +%H)" \* 3600 + "$(date +%M)" \* 60 + "$(date +%S)")
    delta=$((target - now))
    # Just done (or the clock is a few seconds early): the next one is tomorrow.
    if [ "$delta" -le 60 ]; then
        delta=$((delta + 86400))
    fi
    echo "$delta"
}

if [ "${1:-}" = "daily" ]; then
    # docker stop sends TERM: leave at once instead of being killed after the grace period.
    trap 'exit 0' TERM INT
    seconds_until_next > /dev/null # a malformed BACKUP_TIME stops here, with the reason
    echo "$(date -Iseconds) daily backup at $BACKUP_TIME ($(date +%Z)), into $BACKUP_DIR, kept $RETENTION_DAYS days"
    while :; do
        sleep "$(seconds_until_next)" &
        wait $!
        # A separate process: a failed dump is logged and tomorrow's backup still runs.
        sh "$SELF" || true
    done
fi

STAMP="$(date +%Y%m%d-%H%M%S)"
TARGET="$BACKUP_DIR/buildcheck-$STAMP.sql.gz"
TMP="$TARGET.partial"

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR" 2>/dev/null || true

# In the backup service (PGHOST is set) pg_dump connects over the compose network with
# the PG* variables of that service; on the host it runs inside the postgres container
# with the credentials that container was started with. Either way no password ever
# appears on a command line or in this script.
dump() {
    if [ -n "${PGHOST:-}" ]; then
        pg_dump --clean --if-exists --no-owner
    else
        docker compose exec -T postgres sh -c \
            'pg_dump --clean --if-exists --no-owner -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
    fi
}

if ! dump | gzip -9 > "$TMP"; then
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

# Rotation: keep the last RETENTION_DAYS days. `-exec ... \;` works with GNU find and
# with the busybox find of the backup service alike.
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'buildcheck-*.sql.gz' -mtime "+$RETENTION_DAYS" -exec rm -f {} \;
find "$BACKUP_DIR" -maxdepth 1 -type f -name '*.partial' -mtime +1 -exec rm -f {} \;

echo "$(date -Iseconds) backup ok: $TARGET ($(du -h "$TARGET" | cut -f1)), kept: $(find "$BACKUP_DIR" -maxdepth 1 -name 'buildcheck-*.sql.gz' | wc -l)"
