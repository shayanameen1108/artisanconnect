# Operations

Cloudflare inventory, offline CI, isolated PR previews, `staging` -> required-reviewer `production` deploys (`cf@1.0.0`), per-Worker secrets, Cloudflare Email Sending, daily `age`-encrypted R2 D1 backups with weekly automated restore verification, D1 Time Travel recovery, POPIA erasure cleanup monitoring, and accepted risks for ArtisanConnect.

## Cloudflare inventory

Canonical Worker names, live D1 UUIDs, R2 bucket names, and custom domain live in [`cloudflare.resources.json`](../cloudflare.resources.json) and are consumed by [`cloudflare.config.ts`](../cloudflare.config.ts), [`vite.config.ts`](../vite.config.ts), CI workflows, and backup scripts.

| Item                | Current state                                                                                                                                                              |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Account             | Supplied via GitHub Actions variable `CLOUDFLARE_ACCOUNT_ID` (never hardcoded in `cloudflare.config.ts`)                                                                   |
| Production Worker   | `artisanconnect-production` — custom domain `artisanconnect.co.za`, `workersDev: false`, `previewUrls: false`, cron `* * * * *` (`src/server.ts`)                          |
| Production D1       | Binding `DB` — database `artisanconnect-production`, UUID `3874eb0d-f6f5-4d2d-992e-96381a3d21e6` (live `d1_migrations` history preserved)                                  |
| Production R2       | Binding `R2` — bucket `artisanconnect-production` (configure a 1-day lifecycle rule to abort incomplete multipart uploads)                                                 |
| Staging Worker      | `artisanconnect-staging` — `https://artisanconnect-staging.weathered-shadow-5138.workers.dev`, `workersDev: true`, `previewUrls: false`                                    |
| Staging D1          | Binding `DB` — database `artisanconnect-staging`, UUID `658d50d5-6b9f-4d92-afe8-6e1e80570c82` (overridable via `CLOUDFLARE_STAGING_D1_ID`)                                 |
| Staging R2          | Binding `R2` — bucket `artisanconnect-staging` (overridable via `CLOUDFLARE_STAGING_R2_BUCKET`)                                                                            |
| Preview resources   | Isolated branch preview Worker (`cf previews deploy`), dedicated preview D1 (`CLOUDFLARE_PREVIEW_D1_ID`, required) and preview R2 (`artisanconnect-preview`)               |
| Transactional Email | Binding `SEND_EMAIL` — native Cloudflare Email Sending (`bindings.sendEmail()`) sending from `ArtisanConnect <noreply@mail.artisanconnect.co.za>` on deployed environments |
| Images & Workers AI | Binding `IMAGES` (`bindings.images()`) everywhere; binding `AI` (`bindings.ai()`) scoped strictly to deployed targets (`preview`, `staging`, `production`)                 |
| Rate Limiting       | Binding `IP_LIMIT` — namespaces `1003` (production, `20/60s`), `1002` (staging, `20/60s`), `1001` (preview/local, `100/60s`)                                               |
| Observability       | Workers Logs + Workers Issues enabled (`observability: { enabled: true, issues: { enabled: true } }`)                                                                      |

Both [`cloudflare.config.ts`](../cloudflare.config.ts) and [`.github/workflows/check.yml`](../.github/workflows/check.yml) enforce hard isolation guards: preview and staging jobs refuse to run migrations or deploy if their D1 UUID or R2 bucket matches production (and previews also reject staging resources).

## CI, PR previews, staging, and production deploys

[`.github/workflows/check.yml`](../.github/workflows/check.yml) runs with top-level `permissions: { contents: read }`, `persist-credentials: false`, and `voidzero-dev/setup-vp@v1.22.0` on every push to `main`, pull request, and manual `workflow_dispatch`:

1. **`check` (100% offline, zero Cloudflare tokens; job ID matches the `main` branch ruleset):**
   - Runs `vp run ready` (`cf workers types`, `vp check`, `check:tokens`, `vp test run` via `@cloudflare/vitest-plugin@1.11.1`, `vp run build`, and `pnpm cf deploy --prebuilt --dry-run`).
   - Applies local D1 migrations (`vp run db:migrate:local`).
   - Builds preview and staging outputs offline and runs `cf previews deploy --prebuilt --dry-run` and `cf deploy --prebuilt --mode staging --dry-run`.
   - Runs `vp run test:smoke` (Playwright E2E + light/dark/`320px` axe checks against `vp run build:local` + `vp preview`).
2. **`preview` (non-fork pull requests only, `environment: preview`):**
   - Asserts `CLOUDFLARE_PREVIEW_D1_ID` is set and matches neither `productionD1Id` nor `stagingD1Id`, and `CLOUDFLARE_PREVIEW_R2_BUCKET` matches neither production nor staging **before** running any migration.
   - Applies Drizzle SQL migrations in `db/migrations/` to `CLOUDFLARE_PREVIEW_D1_ID`.
   - Builds Preview Build Output with `CLOUDFLARE_PREVIEW_BUILD=true vp build --mode preview` (working around `cloudflare/cf#532`).
   - Deploys the isolated PR preview via `pnpm cf previews deploy --prebuilt --preview-name "pr-<number>"` (with preview binding variables and optional `--secrets-file` from `PREVIEW_SECRETS_JSON`). Better Auth `1.7.30` allows `*-artisanconnect-production.*.workers.dev` via `baseURL.allowedHosts` and `trustedOrigins`.
   - On PR close, [`.github/workflows/preview-cleanup.yml`](../.github/workflows/preview-cleanup.yml) deletes the `pr-<number>` preview with explicit `--worker artisanconnect-production` (`cloudflare/cf#948`), tolerating 404s.
3. **`staging` (`main` push or `workflow_dispatch` on `main` tip, serialized `concurrency: staging`, `environment: staging`):**
   - Verifies `$GITHUB_SHA` matches the tip of `main` via `gh api "repos/$GITHUB_REPOSITORY/commits/main" --jq .sha`.
   - Guards staging D1/R2 against production IDs before migrations.
   - Builds staging output (`vp run build:staging`), captures a staging D1 Time Travel bookmark, applies migrations by UUID (`pnpm cf d1 migrations apply`), deploys via `pnpm cf deploy --prebuilt --mode staging --force`, and verifies `GET /`.
4. **`deploy` (runs after `check` and `staging` pass, gated behind GitHub required reviewers on `environment: production`, serialized `concurrency: production`):**
   - Re-verifies `$GITHUB_SHA` matches the tip of `main` via `gh api "repos/$GITHUB_REPOSITORY/commits/main" --jq .sha` after manual approval.
   - Reads `productionD1Id` from `cloudflare.resources.json`.
   - Builds production Build Output via `vp build` (working around `cloudflare/cf#532`).
   - Captures a D1 Time Travel bookmark via `pnpm cf d1 time-travel get-bookmark <UUID>` and records it in `$GITHUB_STEP_SUMMARY`.
   - Applies backward-compatible SQL migrations by UUID via `pnpm cf d1 migrations apply <UUID> --dir ./db/migrations` (wire-compatible with existing `d1_migrations` history).
   - Deploys the prebuilt output via `pnpm cf deploy --prebuilt --force` and verifies `GET /` on `https://artisanconnect.co.za`.

## Secrets management & Better Auth rotation

Production and staging secrets live in GA per-Worker secrets (`cf workers secrets`) and are tracked in the workspace secret inventory (`ops/cloud/02-email-secrets-r2/SECRET_INVENTORY.md`):

| Secret                    | Environments                       | Purpose & rotation                                                                                                                                  |
| ------------------------- | ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BETTER_AUTH_SECRETS`     | `production`, `staging`, `preview` | Versioned Better Auth signing/encryption keys (`<int>:<secret>,<int>:<secret>`). Replaces legacy `BETTER_AUTH_SECRET` (still accepted as fallback). |
| `TURNSTILE_SECRET_KEY`    | `production`, `staging`            | Cloudflare Turnstile server-side verification key                                                                                                   |
| `PAYMENTS_WEBHOOK_SECRET` | `production`, `staging`            | Signs fake launch payment adapter webhooks (and future provider webhooks)                                                                           |

```sh
# Set or rotate a single secret interactively
pnpm cf workers secrets update BETTER_AUTH_SECRETS --worker artisanconnect-production

# Non-interactive / scripted update
printf '%s' "$SECRET_VALUE" | pnpm cf workers secrets update BETTER_AUTH_SECRETS --worker artisanconnect-production --type secret_text

# Zero-downtime Better Auth key rotation (prepend new integer version, wait session TTL, then prune old version):
#   1. Generate new 32-byte key: openssl rand -base64 32
#   2. Overlap: BETTER_AUTH_SECRETS="2:<new-key>,1:<old-key>"
#   3. After session TTL: BETTER_AUTH_SECRETS="2:<new-key>"
```

Local development loads secrets from gitignored `.env` or `.dev.vars` (`docs/local.env.example`).

### Required GitHub Actions settings

- **Repository variables:** `CLOUDFLARE_ACCOUNT_ID`
- **`preview` environment:**
  - Secrets: `CLOUDFLARE_API_TOKEN` (scoped to preview Worker + preview D1/R2), optional `PREVIEW_SECRETS_JSON`
  - Variables: `CLOUDFLARE_PREVIEW_D1_ID` (required for live previews), optional `CLOUDFLARE_PREVIEW_R2_BUCKET`, optional `CLOUDFLARE_PREVIEW_APP_URL`, optional `CLOUDFLARE_PREVIEW_TURNSTILE_SITE_KEY`
- **`staging` environment:**
  - Secret: `CLOUDFLARE_API_TOKEN` (scoped to staging Worker + staging D1/R2)
  - Variables: optional `CLOUDFLARE_STAGING_D1_ID` (defaults to `658d50d5-6b9f-4d92-afe8-6e1e80570c82`), optional `CLOUDFLARE_STAGING_R2_BUCKET`, optional `STAGING_URL`
- **`production` environment (configure with required reviewers):**
  - Secret: `CLOUDFLARE_API_TOKEN` (Workers/D1/R2 deploy token)
  - Variable: optional `PRODUCTION_URL` (defaults to `https://artisanconnect.co.za`)
- **`backup-write` environment (write-only backup credential; no decryption key, no R2 admin key):**
  - Secrets: `CLOUDFLARE_D1_BACKUP_TOKEN` (D1 Edit only), `R2_BACKUP_ACCESS_KEY_ID` & `R2_BACKUP_SECRET_ACCESS_KEY` (bucket-scoped `Object Read & Write`), optional `BACKUP_HEARTBEAT_URL`
  - Variables: `CLOUDFLARE_ACCOUNT_ID` (inherited from repository variables or set on environment), `BACKUP_AGE_PUBLIC_KEY` (`age1...` or `age1pq1...`), `R2_BACKUP_ENDPOINT`, `R2_BACKUP_BUCKET`
- **`backup-restore-verify` environment (separate read-only R2 credential + `age` private key):**
  - Secrets: `BACKUP_AGE_PRIVATE_KEY`, `R2_RESTORE_ACCESS_KEY_ID`, `R2_RESTORE_SECRET_ACCESS_KEY` (`Object Read Only`), optional `BACKUP_RESTORE_HEARTBEAT_URL` / `BACKUP_HEARTBEAT_URL`
  - Variables: `R2_BACKUP_ENDPOINT`, `R2_BACKUP_BUCKET`

## Daily D1 backups & weekly off-host restore verification

[`.github/workflows/backup.yml`](../.github/workflows/backup.yml) replaces legacy GPG GitHub-artifact backups with unified `age` + Bucket-Locked R2 backups running **daily at `01:23 UTC`** (and on manual `workflow_dispatch`):

1. **`backup` ([`.github/scripts/backup-d1.sh`](../.github/scripts/backup-d1.sh)) — runs daily:**
   - Reads `workerName` (`artisanconnect-production`) and `productionD1Id` (`3874eb0d-f6f5-4d2d-992e-96381a3d21e6`) from `cloudflare.resources.json`.
   - Polls Cloudflare's D1 Export REST API into a private `0700` `mktemp -d` directory cleaned by `trap`.
   - Encrypts the SQL dump with `age` `v1.4.0` using **only** `BACKUP_AGE_PUBLIC_KEY` and deletes plaintext SQL immediately.
   - Uploads `d1/artisanconnect-production/<YYYY-MM-DDTHH-MM-SSZ>-<uuid>.sql.age` via `rclone` (`no_check_bucket = true`) into the Bucket-Locked R2 backups bucket (`infra-db-backups`).
   - Pings `secrets.BACKUP_HEARTBEAT_URL` when configured.
2. **`verify-restore` ([`.github/scripts/verify-d1-restore.sh`](../.github/scripts/verify-d1-restore.sh)) — runs weekly on Sundays (UTC) and on `workflow_dispatch`:**
   - Runs in the separate `backup-restore-verify` environment holding strictly read-only R2 credentials and `BACKUP_AGE_PRIVATE_KEY`.
   - Downloads the encrypted `.sql.age` export, decrypts with `age --decrypt`, restores into SQLite with `sqlite3 -bail` + `.bail on`, asserts `PRAGMA integrity_check` returns `ok`, and asserts at least `20` non-internal application tables exist.
   - Pings `BACKUP_RESTORE_HEARTBEAT_URL` (or `BACKUP_HEARTBEAT_URL`) on verified restore.

### Manual restore from encrypted R2 backup

1. Download the desired `.sql.age` archive from the locked R2 bucket using a read-only R2 credential.
2. Decrypt locally with the offline `age` private identity:
   ```sh
   age --decrypt --identity ./age-identity.txt --output artisanconnect.sql artisanconnect.sql.age
   ```
3. Verify locally in SQLite first:
   ```sh
   { printf '.bail on\n'; cat artisanconnect.sql; } | sqlite3 -bail /tmp/verify.sqlite \
     && sqlite3 -bail /tmp/verify.sqlite "PRAGMA integrity_check;"
   ```
4. Import into a fresh D1 database (`pnpm cf d1 create artisanconnect-restore-test`) or restore in place with D1 Time Travel when within the 30-day window.

### Verified restore record

Log the first live production restore verification here (and any manual DR drills) per `STANDARDS.md §7`. Automated weekly checks run in `.github/workflows/backup.yml` (`verify-restore`).

| Date (UTC)               | Backup object key                                         | Runner / Operator               | `PRAGMA integrity_check` | Tables verified | Notes                                                                                                                                                 |
| ------------------------ | --------------------------------------------------------- | ------------------------------- | ------------------------ | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| _Pending first live run_ | `d1/artisanconnect-production/<timestamp>-<uuid>.sql.age` | `backup.yml` (`verify-restore`) | _Pending_                | _>= 20_         | Run `workflow_dispatch` on `Daily D1 Backup & Weekly Restore Verify` after provisioning `backup-write` and `backup-restore-verify` secrets/variables. |

## Recover from a failed D1 migration

Every staging and production deploy records a pre-migration Time Travel bookmark in the GitHub Actions job summary. To revert production D1 to that bookmark:

```sh
pnpm cf d1 time-travel restore "$(jq -er '.productionD1Id' cloudflare.resources.json)" --bookmark <BOOKMARK> --force
```

Restoring discards writes after the bookmark and rewinds `d1_migrations`. Roll back Worker code first if the deployed Worker expects the newer schema, then fix the migration before re-deploying.

## Monitor account erasure cleanup

Migration `0040_pending-erasure-cleanup.sql` adds the D1 `erasure_cleanups` queue processed by the every-minute cron (`src/server.ts`). An erasure records its remaining R2 keys and confirmation address in the same batch as the account changes. The Worker attempts deletion immediately and the cron retries if R2 fails. Search Workers Logs for `erasure.r2_delete_failed` using the Data request ID. The queue drops its copy of the address once the files are deleted and then attempts the confirmation email.

## Dependency updates

[`renovate.json`](../renovate.json) schedules grouped weekly PRs on Mondays before `04:00 UTC` with a 3-day `minimumReleaseAge` across Vite+ (`group:vitePlus`), Cloudflare toolchain (`cf`, `@cloudflare/vite-plugin`, `@cloudflare/vitest-plugin`, `miniflare`), Better Auth (manual schema/migration review), Node.js LTS, GitHub Actions, and other non-major npm updates.

## Accepted risks

| Risk                                                                                                                                                              | Mitigation                                                                                                                                                                                                                                                                                                                   |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R2 objects (`artisanconnect-production`: job/profile/completion/dispute photos, voice notes, verification docs, data exports) have no off-Cloudflare backup in v1 | Backups cover D1 databases only (daily `age`-encrypted exports to Bucket-Locked R2 + 30-day D1 Time Travel). Upload rollback retries R2 deletes and POPIA erasure uses the durable `erasure_cleanups` retry queue with structured `console.error` Workers Logs; configure a 1-day incomplete-multipart lifecycle rule on R2. |
| R2 Bucket Lock modification by admin keys                                                                                                                         | Strict credential separation: `Admin Read & Write` keys never touch CI or hosts; backup jobs use bucket-scoped `Object Read & Write` + `age` public key only.                                                                                                                                                                |
| Launch fake payment checkout (`/fake-checkout/$collectionId`) is live until a real provider replaces `src/domain/fakes/payments.ts`                               | Documented launch-stage behavior (#111); no real money moves at launch. Gate/remove fake checkout before onboarding live payments.                                                                                                                                                                                           |
| Unexpected metered usage (R2 > 10 GB, Workers AI, Images)                                                                                                         | Monitor Workers Paid billing alerts and review Cloudflare usage monthly.                                                                                                                                                                                                                                                     |
