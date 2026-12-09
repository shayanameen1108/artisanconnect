#!/usr/bin/env bash
# Weekly off-host restore verification for age-encrypted D1 SQL backups in R2.
# Uses a separate read-only R2 credential and the age private key (never stored
# in backup-write jobs or on production hosts).
#
# Required env:
#   BACKUP_AGE_PRIVATE_KEY        age secret identity key
#   R2_BACKUP_ENDPOINT            https://<account-id>.r2.cloudflarestorage.com
#   R2_BACKUP_BUCKET              Bucket-Locked R2 backups bucket
#   R2_RESTORE_ACCESS_KEY_ID      Read-only R2 access key
#   R2_RESTORE_SECRET_ACCESS_KEY  Read-only R2 secret key
# Optional env:
#   R2_OBJECT_KEY                 Specific object key to verify (default: newest under d1/<worker>/)
#   D1_BACKUP_PREFIX              R2 key prefix (default: d1/<worker-name>)
#   MIN_EXPECTED_TABLES           Minimum non-internal SQLite tables expected after restore (default: 1)
set -euo pipefail

: "${BACKUP_AGE_PRIVATE_KEY:?Set BACKUP_AGE_PRIVATE_KEY}"
: "${R2_BACKUP_ENDPOINT:?Set R2_BACKUP_ENDPOINT}"
: "${R2_BACKUP_BUCKET:?Set R2_BACKUP_BUCKET}"
: "${R2_RESTORE_ACCESS_KEY_ID:?Set R2_RESTORE_ACCESS_KEY_ID}"
: "${R2_RESTORE_SECRET_ACCESS_KEY:?Set R2_RESTORE_SECRET_ACCESS_KEY}"

resources_file="cloudflare.resources.json"
worker_name=$(jq -er '.workerName' "$resources_file")
prefix=${D1_BACKUP_PREFIX:-d1/$worker_name}
min_tables=${MIN_EXPECTED_TABLES:-1}

work_dir=$(mktemp -d)
chmod 700 "$work_dir"
trap 'rm -rf -- "$work_dir"' EXIT

cat >"$work_dir/rclone.conf" <<EOF
[r2]
type = s3
provider = Cloudflare
access_key_id = ${R2_RESTORE_ACCESS_KEY_ID}
secret_access_key = ${R2_RESTORE_SECRET_ACCESS_KEY}
endpoint = ${R2_BACKUP_ENDPOINT}
acl = private
no_check_bucket = true
EOF
chmod 600 "$work_dir/rclone.conf"

object_key=${R2_OBJECT_KEY:-}
if [ -z "$object_key" ]; then
  latest=$(rclone --config "$work_dir/rclone.conf" lsf "r2:${R2_BACKUP_BUCKET}/${prefix}" \
    --files-only --include "*.sql.age" | sort | tail -n 1)
  if [ -z "$latest" ]; then
    echo "::error::No .sql.age backup found under r2:${R2_BACKUP_BUCKET}/${prefix}" >&2
    exit 1
  fi
  object_key="${prefix}/${latest}"
fi

echo "Verifying encrypted backup: ${object_key}"
rclone --config "$work_dir/rclone.conf" copyto \
  "r2:${R2_BACKUP_BUCKET}/${object_key}" \
  "$work_dir/backup.sql.age"
test -s "$work_dir/backup.sql.age"

printf '%s\n' "$BACKUP_AGE_PRIVATE_KEY" >"$work_dir/identity.txt"
chmod 600 "$work_dir/identity.txt"

age --decrypt --identity "$work_dir/identity.txt" \
  --output "$work_dir/backup.sql" \
  "$work_dir/backup.sql.age"

if [ ! -s "$work_dir/backup.sql" ] || ! grep -q '[^[:space:]]' "$work_dir/backup.sql"; then
  echo "::error::Decrypted SQL backup is empty: ${object_key}" >&2
  exit 1
fi

# Fail immediately on any SQL error instead of continuing with a partial restore.
{
  printf '.bail on\n'
  cat "$work_dir/backup.sql"
} | sqlite3 -bail "$work_dir/restore.sqlite"

integrity=$(sqlite3 -bail "$work_dir/restore.sqlite" "PRAGMA integrity_check;")
if [ "$integrity" != "ok" ]; then
  echo "::error::SQLite integrity check failed: $integrity" >&2
  exit 1
fi

table_count=$(sqlite3 -bail "$work_dir/restore.sqlite" \
  "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%';")
if [ "$table_count" -lt "$min_tables" ]; then
  echo "::error::Restored SQLite database contains ${table_count} tables (expected at least ${min_tables})" >&2
  exit 1
fi

echo "Restore verified: integrity_check=ok, tables=${table_count}"
