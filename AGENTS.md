# Agents

Cape Town marketplace for hiring verified Artisans (`artisanconnect.co.za`) running on Cloudflare Workers (`cf@1.0.0`), TanStack Start, Vite+, D1, R2, Images, Workers AI, Cloudflare Email Sending, Drizzle ORM, Better Auth, and shadcn/ui.

## Guardrails

Stop and ask if a task would break any of these:

- **Latest stable defaults & preserved identities**: depart from upstream defaults only for a product requirement or upstream limitation, and record why (comment, README, or ADR). Preserve live Cloudflare resource identities (`cloudflare.resources.json`, `cloudflare.config.ts`) and committed D1 migration history (`db/migrations/`). Do not reintroduce `void` or `wrangler`.
- **`cf@1.0.0` deploys from `main` (staging -> production) & isolated PR previews**: deploy via `pnpm cf deploy --prebuilt` from CI on `main` (`staging` automatically, then `production` behind GitHub Environment required-reviewer approval), capturing a D1 Time Travel bookmark before applying migrations by UUID. Keep `workersDev: false` and `previewUrls: false` on production. Preview and staging builds must never bind to production D1 or R2 resources.
- **Day-1 `cf@1.0.0` guardrails**:
  - Keep `worker.entrypoint` as a string (`"./src/server.ts"`) in `cloudflare.config.ts` to avoid TypeScript 6/7 circular `Env` errors (`cloudflare/workers-sdk#17421`), and omit `entrypoint` when `mode === "test"` so `@cloudflare/vitest-plugin@1.11.1` loads `cloudflare.config.ts` directly.
  - Build mode-specific artifacts with `vp build` / `vp build --mode <target>` (and `CLOUDFLARE_PREVIEW_BUILD=true vp build --mode preview`) rather than `cf build --mode` (`cloudflare/cf#532`), then deploy with `pnpm cf deploy --prebuilt` / `pnpm cf previews deploy --prebuilt`.
  - Pass `--worker artisanconnect-production` explicitly on `cf previews delete` (`cloudflare/cf#948`), pass explicit D1 UUIDs (with `--local` locally) on `cf d1 migrations apply`, and capture a Time Travel bookmark via `cf d1 time-travel get-bookmark` before remote migrations.
- **Offline-first `vp run ready`**: keep the Workers AI binding (`AI`) omitted in `local`/`development`/`test` modes (`cloudflare.config.ts`) so `vp dev`, `vp test run`, `vp run ready`, and offline CI run with zero `CLOUDFLARE_API_TOKEN`.
- **Exportable encrypted data, POPIA & secrets**: production D1 is backed up **daily** as `age`-encrypted `.sql.age` exports uploaded to a Bucket-Locked R2 bucket (`BACKUP_AGE_PUBLIC_KEY` + dedicated `CLOUDFLARE_D1_BACKUP_TOKEN`) with **weekly** automated off-host `sqlite3 -bail` restore checks; R2 media has no off-Cloudflare backup in v1 (documented accepted risk in [`docs/operations.md`](docs/operations.md#accepted-risks)). Never silently swallow POPIA R2 deletion failures. Never commit `.env` or secrets in code/config; production secrets live in GA per-Worker `cf workers secrets` (`BETTER_AUTH_SECRETS` for zero-downtime key rotation).
- **Schema-pinned Better Auth & Drizzle**: keep `better-auth` exact-pinned (`1.7.30`) and `drizzle-orm` exact-pinned (`0.45.4`); auth upgrades require a separate migration review.
- **External changes**: get owner approval before pushing branches, opening or merging pull requests, changing GitHub or Cloudflare settings, or triggering live deployments. Also ask before destructive data or migration changes and changes to deployed resource identities.

## Commands

See [`package.json`](package.json) and [`README.md`](README.md#scripts) for all scripts. Never duplicate `vite.config.ts` `run.tasks` names in `package.json` `scripts`.

- `vp run ready` — full offline check gate (`cf:types`, `vp check`, `check:tokens`, `vp test run`, `vp run build`, `cf deploy --prebuilt --dry-run`); every commit must pass it.
- `vp run db:migrate:local` — applies committed Drizzle migrations in `db/migrations/` to local Miniflare D1 (`.cloudflare/state/v3`).
- `vp run test:smoke` — runs offline Playwright E2E and light/dark/`320px` axe checks against the local preview build (`vp run build:local` + `vp preview`).
- `vp run dev` — prepares `.env`, applies local D1 migrations, and starts dev server on `http://localhost:3000` (local mailbox at `/dev/mail`).

## Stack & references

- **Cloudflare toolchain (`cf@1.0.0`, `@cloudflare/vite-plugin@2.0.0`, `@cloudflare/vitest-plugin@1.11.1`)**: `cloudflare.config.ts` owns Worker config, bindings, domains, and the `* * * * *` cron trigger; `src/server.ts` delegates HTTP to `@tanstack/react-start/server-entry` and scheduled runs to `scheduledSystemFromEnv(env)`. Better Auth stays inside `src/domain/accounts/` (never mounted as HTTP).
- **Vite+, TanStack, shadcn**: follow `node_modules/vite-plus/docs/`. Use `vp exec shadcn add <component>` and preserve generated UI primitives and product tokens in `src/styles.css`.
- **Implementation, D1 migrations, logging & review**: [`CODING_STANDARDS.md`](CODING_STANDARDS.md).
- **Cloudflare inventory, staging/production deploys, PR previews, `age` R2 backups, Time Travel recovery & accepted risks**: [`docs/operations.md`](docs/operations.md).

## Agent skills

### Issue tracker

Issues live in this repo's GitHub Issues (via `gh`). See [`docs/agents/issue-tracker.md`](docs/agents/issue-tracker.md).

### Triage labels

Default vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See [`docs/agents/triage-labels.md`](docs/agents/triage-labels.md).

### Domain docs

Single-context: root [`GLOSSARY.md`](GLOSSARY.md) and [`docs/adr/`](docs/adr/). See [`docs/agents/domain.md`](docs/agents/domain.md).
