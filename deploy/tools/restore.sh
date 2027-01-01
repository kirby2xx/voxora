#!/bin/sh
# Replaces everything with a backup. Stop the server first: docker compose stop server
set -eu
out="${BACKUP_DIR:-/backups}"; files="${FILES_DIR:-/data}"
if [ $# -lt 1 ]; then echo "Which backup? Run: docker compose run --rm restore NAME"; ls -1t "$out" | grep '^voxora-' || echo "(none yet)"; exit 1; fi
src="$out/$(basename "$1" .tar.gz).tar.gz"; [ -f "$src" ] || { echo "No backup called $1"; exit 1; }
work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
tar -xzf "$src" -C "$work"; ( cd "$work" && sha256sum -c checksums >/dev/null ) || { echo "That backup is damaged. Nothing was changed."; exit 1; }
if [ "${2:-}" != "--yes" ]; then printf 'This replaces ALL current data with %s. Type yes to continue: ' "$(basename "$src")"; read -r a; [ "$a" = yes ] || { echo "Cancelled."; exit 1; }; fi
PGOPTIONS="-c client_min_messages=warning" psql -v ON_ERROR_STOP=1 -q -c 'DROP SCHEMA public CASCADE' -c 'CREATE SCHEMA public'
pg_restore --no-owner --exit-on-error --single-transaction --dbname="$PGDATABASE" "$work/database.dump"
rm -rf "$files/files"; tar -xf "$work/files.tar" -C "$files"; chown -R "${FILES_OWNER:-1000:1000}" "$files/files" 2>/dev/null || true
echo "Restored. Start the server again: docker compose up -d"
