# Operations

Cloudflare setup, staging-to-production deploys, Renovate, GPG-encrypted D1 backup/restore, D1 migration recovery, and accepted risks for ArtisanConnect.

## Cloudflare setup

| Item                  | Current state                                                                                                                                                                                                                  |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Account               | **Work** (Workers Paid, `CLOUDFLARE_ACCOUNT_ID` set as GitHub Actions var)                                                                                                                                                     |
| Production Worker     | `artisanconnect-production` (`artisanconnect.co.za`, `www.artisanconnect.co.za`; `workers_dev: false`, `preview_urls: false`, `observability: { enabled: true }`)                                                              |
| Staging Worker        | `artisanconnect-staging` (`artisanconnect-staging.weathered-shadow-5138.workers.dev`; `workers_dev: true`, `preview_urls: false`)                                                                                              |
| Production D1         | `artisanconnect-production` (`3874eb0d-f6f5-4d2d-992e-96381a3d21e6`, in `cloudflare-environments.ts`)                                                                                                                          |
| Staging D1            | `artisanconnect-staging` (`658d50d5-6b9f-4d92-afe8-6e1e80570c82`, in `cloudflare-environments.ts`)                                                                                                                             |
| R2 Buckets            | `artisanconnect-production` (prod), `artisanconnect-staging` (staging)                                                                                                                                                         |
| Other bindings        | `IMAGES`, `SEND_EMAIL`, `IP_LIMIT` rate limiter, `AI` (`remote: true` on `staging` and `production` only; omitted on `local` so `vp run ready` runs offline)                                                                   |
| Cron                  | `crons/system.ts` (`* * * * *` — `runDueClocks` + `runPayouts`)                                                                                                                                                                |
| GitHub secrets & vars | `CLOUDFLARE_API_TOKEN` (deploy secret), `CLOUDFLARE_D1_BACKUP_TOKEN` (D1 Edit backup secret), `CLOUDFLARE_ACCOUNT_ID` (var), `CLOUDFLARE_WORKERS_SUBDOMAIN` (staging var), `D1_BACKUP_PUBLIC_KEY` (armored GPG public key var) |

## CI and deploys

[`.github/workflows/check.yml`](../.github/workflows/check.yml) runs `vp run ready` offline (no `CLOUDFLARE_API_TOKEN`) on every pull request and push to `main`.

On a push to `main` or manual `workflow_dispatch` on `main`, after `check` passes:

1. `deploy-staging` deploys `WORKER_TARGET=staging` (`vp run deploy:staging`) to the GitHub `staging` environment (`concurrency: staging`, `cancel-in-progress: false`, tip-of-`main` guard).
2. `deploy-production` runs after `deploy-staging` and waits for required-reviewer approval on the GitHub `production` environment (`concurrency: production`, `cancel-in-progress: false`, tip-of-`main` guard), deploying `WORKER_TARGET=production` (`vp run deploy:production`).

If an older push's deploy or manual approval arrives after a newer commit has reached `main`, the tip-of-`main` guard skips it so production cannot be rolled backward. Use manual `workflow_dispatch` on `main` to redeploy if needed.

## Dependency updates

The Hosted Mend Renovate GitHub App is configured by [`renovate.json`](../renovate.json) to open weekly grouped pull requests on Mondays (before `04:00 UTC`) with a 3-day `minimumReleaseAge` (`internalChecksFilter: "strict"`), clearing pnpm's 24-hour `minimumReleaseAge: 1440`. `better-auth` (`1.7.12`) and `recharts` (`3.10.1`) stay exact-pinned and require deliberate review before bumping.

## Restore a GPG-encrypted D1 Backup

[`.github/workflows/backup.yml`](../.github/workflows/backup.yml) runs every Sunday at `02:07 UTC` and on manual dispatch from `main`. `.github/scripts/backup-d1.sh` discovers production D1 UUIDs from committed `void.lock.json` (skipping `ENVIRONMENT=local|staging` and `-(local|staging)` database names), encrypts each export in a private `mktemp -d` with `D1_BACKUP_PUBLIC_KEY`, and uploads `d1-backup-<YYYY-MM-DD>` for 84 days.

> **Operator note (one-time lock reconciliation):** Committed `void.lock.json` currently records `ENVIRONMENT: "local"` with no production `database_id`, so `backup-d1.sh` will gracefully skip (`count=0`) until `void.lock.json` is reconciled against the live `WORKER_TARGET=production` deploy (recording `artisanconnect-production` D1 `3874eb0d-f6f5-4d2d-992e-96381a3d21e6`). After reconciling and setting `CLOUDFLARE_D1_BACKUP_TOKEN` + `D1_BACKUP_PUBLIC_KEY`, run the Backup workflow once manually to confirm enrollment.

To verify or restore a Backup:

1. Download the artifact from GitHub Actions or run `gh run download <run-id> --name d1-backup-<date>`.
2. Decrypt on a machine holding the private GPG key:
   ```sh
   gpg --output artisanconnect-production.sql --decrypt artisanconnect-production.sql.gpg
   ```
3. Prepare a throwaway or empty target database:
   - **Throwaway verification:** `vp dlx wrangler d1 create artisanconnect-restore-check`
   - **Existing production database:** list schema objects with `vp dlx wrangler d1 execute artisanconnect-production --remote --command "SELECT type, name FROM sqlite_master WHERE type IN ('view', 'table') AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'"`, drop views first, then drop tables.
4. Import the SQL:
   ```sh
   vp dlx wrangler d1 execute <target-db> --remote --file artisanconnect-production.sql
   ```
5. Delete any throwaway database when finished: `vp dlx wrangler d1 delete artisanconnect-restore-check`.

**Verified restore test record:** _Pending `void.lock.json` production reconciliation and first Backup workflow run._

## Recover from a failed D1 migration

Void prints a D1 Time Travel restore bookmark before applying migrations on deploy. Restore with:

```sh
WORKER_TARGET=production vp exec void db restore --bookmark <b>
```

Restoring discards writes after the bookmark. Confirm the live Worker matches the restored schema and fix the migration before deploying again.

Note on migration history tables: existing remote `artisanconnect-staging` and `artisanconnect-production` D1 histories live in Wrangler's `d1_migrations` table; do not switch remote migration bookkeeping to `_void_migrations` without reconciling existing rows first.

## Monitor account erasure cleanup

Migration `0040_pending-erasure-cleanup.sql` adds the D1 queue used by the existing minute cron. An erasure records its remaining R2 keys and confirmation address in the same batch as the account changes. The Worker attempts deletion immediately and the cron retries when R2 fails. Search Workers Logs for `erasure.r2_delete_failed` using the Data request ID. The queue drops its copy of the address once the files are deleted and then attempts the confirmation email.

## Accepted risks

| Risk                                                                                                                                                              | Mitigation                                                                                                                                                                                                                                                                                                                                                                                       |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| R2 objects (`artisanconnect-production`: job/profile/completion/dispute photos, voice notes, verification docs, data exports) have no off-Cloudflare Backup in v1 | R2 has no native versioning and v1 defers off-site S3 sync. D1 metadata and ledger are backed up weekly (GPG-encrypted, 84-day artifacts once `void.lock.json` is reconciled). Upload rollback retries R2 deletes once. Account erasure retries through the D1 queue and the minute cron. Both log failed keys. Configure a 1-day incomplete-multipart lifecycle rule in Cloudflare R2 settings. |
| Launch fake payment checkout (`/fake-checkout/$collectionId`) is live until a real provider replaces `src/domain/fakes/payments.ts`                               | Documented launch-stage behavior (#111); no real money moves at launch. Gate/remove fake checkout before onboarding live payments.                                                                                                                                                                                                                                                               |
| Cloudflare account suspension takes down Worker, D1, and R2                                                                                                       | Code and migrations live in GitHub; weekly GPG-encrypted D1 exports survive account loss.                                                                                                                                                                                                                                                                                                        |
| Unexpected metered usage (R2 > 10 GB, Workers AI, Images)                                                                                                         | Review Cloudflare usage monthly under the Workers Paid plan.                                                                                                                                                                                                                                                                                                                                     |
