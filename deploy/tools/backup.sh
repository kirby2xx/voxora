#!/bin/sh
# Saves the database and uploaded files together as one archive in ./backups.
set -eu
name="voxora-$(date +%Y%m%d-%H%M%S)"; out="${BACKUP_DIR:-/backups}"; files="${FILES_DIR:-/data}"; work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
pg_dump --format=custom --no-owner --file="$work/database.dump"
[ -d "$files/files" ] || mkdir -p "$work/files"
if [ -d "$files/files" ]; then tar -cf "$work/files.tar" -C "$files" files; else tar -cf "$work/files.tar" -C "$work" files; fi
( cd "$work" && sha256sum database.dump files.tar > checksums )
tar -czf "$out/.$name.part" -C "$work" database.dump files.tar checksums
mv "$out/.$name.part" "$out/$name.tar.gz"
keep="${KEEP:-14}"; [ "$keep" -gt 0 ] 2>/dev/null && ls -1t "$out"/voxora-*.tar.gz | tail -n +"$((keep + 1))" | while read -r f; do rm -f "$f"; done
echo "Saved $name.tar.gz ($(du -h "$out/$name.tar.gz" | cut -f1))"
