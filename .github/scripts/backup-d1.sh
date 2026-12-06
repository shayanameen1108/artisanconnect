#!/usr/bin/env bash
# Export production D1 database(s) recorded in void.lock.json and GPG-encrypt
# each dump. Plaintext SQL stays inside a private mktemp directory.
#
# Usage: backup-d1.sh <output dir>   (run from the repo root)
# Env:   CLOUDFLARE_ACCOUNT_ID       Cloudflare account ID
#        CLOUDFLARE_D1_BACKUP_TOKEN  Least-privilege D1 Edit token (never deploy token)
#        D1_BACKUP_PUBLIC_KEY        ASCII-armored GPG public key for encryption
# Writes <output dir>/<database name>.sql.gpg per database and `count=<n>` to $GITHUB_OUTPUT.
# With no provisioned production D1 UUID in void.lock.json, writes nothing, sets count=0, and exits 0.
set -euo pipefail

out_dir=${1:?Usage: backup-d1.sh <output dir>}

# Discover production D1 UUIDs from committed void.lock.json (excluding local/staging DBs).
databases=""
if [ -f void.lock.json ]; then
  databases=$(jq -r '
    if (.resolved.vars.ENVIRONMENT // "") | IN("local", "staging") then
      empty
    else
      .resolved.d1_databases[]?
      | select((.database_name // "") | test("-(local|staging)$") | not)
      | select((.database_id // "") | test("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"))
      | [.database_id, .database_name] | @tsv
    end
  ' void.lock.json | sort -u | sed '/^$/d')
fi

count=0
if [ -z "$databases" ]; then
  echo "No production D1 database UUID recorded in void.lock.json yet; skipping backup."
  if [ -n "${GITHUB_OUTPUT:-}" ]; then
    echo "count=0" >>"$GITHUB_OUTPUT"
  fi
  exit 0
fi

: "${CLOUDFLARE_ACCOUNT_ID:?Set CLOUDFLARE_ACCOUNT_ID}"
: "${CLOUDFLARE_D1_BACKUP_TOKEN:?Set CLOUDFLARE_D1_BACKUP_TOKEN}"
: "${D1_BACKUP_PUBLIC_KEY:?Set D1_BACKUP_PUBLIC_KEY}"

api="https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/d1/database"

cf() {
  local args=(--silent --show-error --fail-with-body --retry 3 --request "$1"
    --header "Authorization: Bearer $CLOUDFLARE_D1_BACKUP_TOKEN")
  if [ $# -ge 3 ]; then
    args+=(--header "Content-Type: application/json" --data "$3")
  fi
  local response
  if ! response=$(curl "${args[@]}" "$2"); then
    echo "::error::$1 $2 failed: $response" >&2
    return 1
  fi
  if [ "$(jq -r '.success' <<<"$response")" != true ]; then
    echo "::error::$1 $2 failed: $(jq -c '.errors' <<<"$response")" >&2
    return 1
  fi
  printf '%s\n' "$response"
}

work_dir=$(mktemp -d)
trap 'rm -rf -- "$work_dir"' EXIT
printf '%s\n' "$D1_BACKUP_PUBLIC_KEY" >"$work_dir/recipient.asc"
gpg --no-options --batch --homedir "$work_dir" --show-keys "$work_dir/recipient.asc" >/dev/null

mkdir -p "$out_dir"
while IFS=$'\t' read -r uuid name; do
  [ -n "$uuid" ] || continue
  echo "::group::$name ($uuid)"
  body='{"output_format":"polling"}'
  while :; do
    if ! response=$(cf POST "$api/$uuid/export" "$body"); then
      echo "::error::Could not back up $name. Check CLOUDFLARE_D1_BACKUP_TOKEN permissions (D1 Edit) and database status." >&2
      exit 1
    fi
    jq -r '.result.messages[]?' <<<"$response"
    status=$(jq -r '.result.status // empty' <<<"$response")
    case $status in
      complete) break ;;
      error)
        echo "::error::Backup of $name failed: $(jq -r '.result.error' <<<"$response")" >&2
        exit 1
        ;;
    esac
    bookmark=$(jq -r '.result.at_bookmark // empty' <<<"$response")
    if [ -z "$bookmark" ]; then
      echo "::error::Backup of $name: D1 returned no bookmark to poll with: $response" >&2
      exit 1
    fi
    body=$(jq -nc --arg bookmark "$bookmark" '{output_format: "polling", current_bookmark: $bookmark}')
    sleep 1
  done

  # The signed URL carries its own credentials: never pass the token and never log it.
  signed_url=$(jq -er '.result.result.signed_url | select(startswith("https://"))' <<<"$response")
  curl --silent --show-error --fail --retry 3 --output "$work_dir/$name.sql" -- "$signed_url"
  test -s "$work_dir/$name.sql"

  gpg --no-options --batch --homedir "$work_dir" --recipient-file "$work_dir/recipient.asc" \
    --output "$out_dir/$name.sql.gpg" --encrypt "$work_dir/$name.sql"
  test -s "$out_dir/$name.sql.gpg"
  rm -f -- "$work_dir/$name.sql"

  echo "Saved $name.sql.gpg ($(wc -c <"$out_dir/$name.sql.gpg" | tr -d ' ') bytes)"
  echo "::endgroup::"
  count=$((count + 1))
done <<<"$databases"

echo "Backed up $count database(s)."
if [ -n "${GITHUB_OUTPUT:-}" ]; then
  echo "count=$count" >>"$GITHUB_OUTPUT"
fi
