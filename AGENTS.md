# Agents

Cape Town marketplace for hiring verified Artisans (`artisanconnect.co.za`) running on Cloudflare Workers, TanStack Start, Vite+, Void, D1, R2, Images, Workers AI, Drizzle ORM, Better Auth, and shadcn/ui.

## Guardrails

Stop and ask if a task would break any of these:

- **Latest stable defaults & preserved identities**: depart from upstream defaults only for a product requirement or upstream limitation, and record why (comment, README, or ADR). Preserve deployed resource identities (`cloudflare-environments.ts` / `void.lock.json`) and committed D1 migration history (`db/migrations/`).
- **Void deploys from `main` (staging → production)**: deploy via `void deploy --platform cloudflare` from CI on `main` (`deploy-staging` automatically, then `deploy-production` behind GitHub Environment manual approval). Never switch to Wrangler/Workers Builds, deploy with `--atomic`, or enable `workers_dev`/`preview_urls` on production.
- **Offline-first `vp run ready`**: keep `ai: { binding: "AI", remote: true }` scoped to `staging` and `production` targets (`cloudflare-environments.ts`) so local dev and PR CI `vp run ready` run offline without `CLOUDFLARE_API_TOKEN`.
- **Exportable encrypted data, POPIA & secrets**: production D1 is backed up weekly as GPG-encrypted `.sql.gpg` artifacts (`D1_BACKUP_PUBLIC_KEY` + dedicated `CLOUDFLARE_D1_BACKUP_TOKEN`); R2 has no off-Cloudflare backup in v1 (documented accepted risk in [`docs/operations.md`](docs/operations.md#accepted-risks)). Never silently swallow POPIA R2 deletion failures. Never commit `.env` or secrets in code/config; production secrets live in Worker secrets (`vp exec void secret put`).
- **Schema-pinned Better Auth**: keep `better-auth` exact-pinned (`1.7.12`); auth upgrades require a separate migration review.
- **External changes**: Get owner approval before pushing branches, opening or merging pull requests, changing GitHub or Cloudflare settings, or triggering live deployments. Also ask before destructive data or migration changes and changes to deployed resource identities.

## Commands

See [`package.json`](package.json) and [`README.md`](README.md#scripts) for all scripts.

- `vp run ready` — full offline CI gate (`vp check`, `check:tokens`, `test:tooling`, `vp test run`, `vp build`, `db:migrate:local`, `ensure-local-env`, `test:smoke`); every commit must pass it.
- `vp run dev` — prepares `.env`, applies local D1 migrations, and starts dev server on `http://localhost:3000` (local mailbox at `/dev/mail`).
- `vp exec void ...` — run Void CLI commands.

## Stack & references

- **Void resources, config, env, deploy**: read `node_modules/void/docs/` (`guide/quickstart.md`, `integrations/frameworks/tanstack-start.md`, `guide/env-vars.md`, `reference/cli.md`) before changing Void config or deployment. Void owns resources and deploy; TanStack Start owns routing and SSR; Better Auth stays integrated inside `src/domain/accounts/` (never mounted as HTTP). Server code intentionally keeps its port-injected `Env` shape (`worker-env.d.ts`, documented exception in [`README.md`](README.md#setup)) rather than `void/env`.
- **Vite+, TanStack, shadcn**: follow `node_modules/vite-plus/docs/`. Use `vp exec shadcn add <component>` and preserve generated UI primitives and product tokens in `src/styles.css`.
- **Implementation, D1 migrations, logging & review**: [`CODING_STANDARDS.md`](CODING_STANDARDS.md).
- **Cloudflare setup, staging/production deploys, GPG backups, Time Travel recovery & accepted risks**: [`docs/operations.md`](docs/operations.md).

## Agent skills

### Issue tracker

Issues live in this repo's GitHub Issues (via `gh`). See [`docs/agents/issue-tracker.md`](docs/agents/issue-tracker.md).

### Triage labels

Default vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See [`docs/agents/triage-labels.md`](docs/agents/triage-labels.md).

### Domain docs

Single-context: root [`GLOSSARY.md`](GLOSSARY.md) and [`docs/adr/`](docs/adr/). See [`docs/agents/domain.md`](docs/agents/domain.md).
