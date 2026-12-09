#!/usr/bin/env bash
# Export the production D1 database via Cloudflare's D1 Export API, encrypt with
# an age public key (private key never present here), and upload to a
# Bucket-Locked Cloudflare R2 bucket via rclone (`no_check_bucket = true`).
#
# Required env:
#   CLOUDFLARE_ACCOUNT_ID        Cloudflare account ID
#   CLOUDFLARE_D1_BACKUP_TOKEN   Least-privilege D1 Edit token (never deploy token)
#   BACKUP_AGE_PUBLIC_KEY        age public recipient key (age1... or age1pq1...)
#   R2_BACKUP_ENDPOINT           https://<account-id>.r2.cloudflarestorage.com
#   R2_BACKUP_BUCKET             Dedicated Bucket-Locked R2 backups bucket
#   R2_BACKUP_ACCESS_KEY_ID      Bucket-scoped Object Read & Write access key
#   R2_BACKUP_SECRET_ACCESS_KEY  Bucket-scoped Object Read & Write secret key
# Optional env:
#   D1_DATABASE_ID               Override production D1 UUID (default: read from cloudflare.resources.json)
#   D1_BACKUP_PREFIX             R2 key prefix (default: d1/<worker-name>)
set -euo pipefail

: "${CLOUDFLARE_ACCOUNT_ID:?Set CLOUDFLARE_ACCOUNT_ID}"
: "${CLOUDFLARE_D1_BACKUP_TOKEN:?Set CLOUDFLARE_D1_BACKUP_TOKEN}"
: "${BACKUP_AGE_PUBLIC_KEY:?Set BACKUP_AGE_PUBLIC_KEY}"
: "${R2_BACKUP_ENDPOINT:?Set R2_BACKUP_ENDPOINT}"
: "${R2_BACKUP_BUCKET:?Set R2_BACKUP_BUCKET}"
: "${R2_BACKUP_ACCESS_KEY_ID:?Set R2_BACKUP_ACCESS_KEY_ID}"
: "${R2_BACKUP_SECRET_ACCESS_KEY:?Set R2_BACKUP_SECRET_ACCESS_KEY}"

resources_file="cloudflare.resources.json"
worker_name=$(jq -er '.workerName' "$resources_file")
database_id=${D1_DATABASE_ID:-$(jq -er '.productionD1Id' "$resources_file")}
if [[ ! "$database_id" =~ ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$ ]]; then
  echo "::error::Invalid or missing production D1 UUID: '$database_id'" >&2
  exit 1
fi

prefix=${D1_BACKUP_PREFIX:-d1/$worker_name}
timestamp=$(date -u +%Y-%m-%dT%H-%M-%SZ)
object_key="${prefix}/${timestamp}-${database_id}.sql.age"

api="https://api.cloudflare.com/client/v4/accounts/${CLOUDFLARE_ACCOUNT_ID}/d1/database/${database_id}/export"

cf_api() {
  local response
  if ! response=$(curl --silent --show-error --fail-with-body --retry 3 --request POST \
    --header "Authorization: Bearer ${CLOUDFLARE_D1_BACKUP_TOKEN}" \
    --header "Content-Type: application/json" \
    --data "$1" "$api"); then
    echo "::error::D1 export request failed: $response" >&2
    return 1
  fi
  if [ "$(jq -r '.success' <<<"$response")" != "true" ]; then
    echo "::error::D1 export API returned errors: $(jq -c '.errors' <<<"$response")" >&2
    return 1
  fi
  printf '%s\n' "$response"
}

work_dir=$(mktemp -d)
chmod 700 "$work_dir"
trap 'rm -rf -- "$work_dir"' EXIT

echo "::group::Export D1 database $worker_name ($database_id)"
body='{"output_format":"polling"}'
while :; do
  response=$(cf_api "$body")
  jq -r '.result.messages[]?' <<<"$response"
  status=$(jq -r '.result.status // empty' <<<"$response")
  case "$status" in
    complete) break ;;
    error)
      echo "::error::D1 export failed: $(jq -r '.result.error' <<<"$response")" >&2
      exit 1
      ;;
  esac
  bookmark=$(jq -r '.result.at_bookmark // empty' <<<"$response")
  if [ -z "$bookmark" ]; then
    echo "::error::D1 export returned no bookmark to poll with: $response" >&2
    exit 1
  fi
  body=$(jq -nc --arg bookmark "$bookmark" '{output_format: "polling", current_bookmark: $bookmark}')
  sleep 1
done

# The signed URL carries its own credentials: never pass the API token and never log it.
signed_url=$(jq -er '.result.result.signed_url | select(startswith("https://"))' <<<"$response")
curl --silent --show-error --fail --retry 3 --output "$work_dir/dump.sql" -- "$signed_url"
test -s "$work_dir/dump.sql"

age --recipient "$BACKUP_AGE_PUBLIC_KEY" --output "$work_dir/dump.sql.age" "$work_dir/dump.sql"
rm -f -- "$work_dir/dump.sql"
test -s "$work_dir/dump.sql.age"
bytes=$(wc -c <"$work_dir/dump.sql.age" | tr -d ' ')

# Configure rclone via ephemeral file with no_check_bucket = true so bucket-scoped
# Object Read & Write credentials never fail on HeadBucket/CreateBucket.
cat >"$work_dir/rclone.conf" <<EOF
[r2]
type = s3
provider = Cloudflare
access_key_id = ${R2_BACKUP_ACCESS_KEY_ID}
secret_access_key = ${R2_BACKUP_SECRET_ACCESS_KEY}
endpoint = ${R2_BACKUP_ENDPOINT}
acl = private
no_check_bucket = true
EOF
chmod 600 "$work_dir/rclone.conf"

rclone --config "$work_dir/rclone.conf" copyto \
  "$work_dir/dump.sql.age" \
  "r2:${R2_BACKUP_BUCKET}/${object_key}"

echo "Uploaded ${object_key} (${bytes} bytes)"
echo "::endgroup::"

if [ -n "${GITHUB_OUTPUT:-}" ]; then
  echo "object_key=${object_key}" >>"$GITHUB_OUTPUT"
  echo "bytes=${bytes}" >>"$GITHUB_OUTPUT"
fi
