# ArtisanConnect

A marketplace for hiring verified Artisans in Cape Town: TanStack Start on Cloudflare Workers, with Vite+, Void, D1, R2, Drizzle ORM, Better Auth, and shadcn/ui (Base UI). Live at https://artisanconnect.co.za.

Each thing is written down once:

| What                        | Where                                                              |
| --------------------------- | ------------------------------------------------------------------ |
| Workspace standards         | `../STANDARDS.md`                                                  |
| What the product does       | #111 on GitHub, then `docs/adr/`                                   |
| The words it uses           | `GLOSSARY.md`                                                      |
| How code is judged          | `CODING_STANDARDS.md`                                              |
| What agents need            | `AGENTS.md` (`CLAUDE.md` symlink)                                  |
| Deploys, backups & recovery | `docs/operations.md`                                               |
| Bindings and environments   | `void.config.ts` / `cloudflare-environments.ts` / `void.lock.json` |
| Secrets                     | `env.ts` + `docs/local.env.example` → `.env`                       |
| Colours, radius, and type   | `src/styles.css`                                                   |
| Every word the app shows    | `src/web/copy.ts`                                                  |

## Setup

[Vite+](https://viteplus.dev) (`vp`) runs everything: it uses the Node in `.node-version` (`26.14.0`) and the pnpm in `package.json` `devEngines`, and ships Vite, Vitest, Oxlint, and Oxfmt as one set pinned in `pnpm-workspace.yaml` with a 24-hour `minimumReleaseAge`. `vp install` sets up the pre-commit hook (`vp staged`), and `postinstall` runs `void prepare` for Void codegen. Run Void's own commands through `vp exec void ...`; its docs ship in `node_modules/void/docs/`.

Core toolchain packages (`vite-plus`, `void`, `@tanstack/react-start`, `@tanstack/react-router`, `@cloudflare/vitest-plugin`) plus `better-auth` (`1.7.12`) and `recharts` (`3.10.1`) are exact-pinned; other dependencies are kept current via Renovate ([`renovate.json`](renovate.json)). Better Auth upgrades require a separate migration review.

```sh
curl -fsSL https://vite.plus | bash   # once per machine
vp install
vp run dev                            # prepares .env, applies local D1 migrations, starts http://localhost:3000; mail at /dev/mail
```

Workers AI (`ai: { binding: "AI", remote: true }`) is scoped to `staging` and `production` targets in `cloudflare-environments.ts`. Locally and in CI (`ENVIRONMENT=local`), `vp dev` and `vp run ready` run completely offline without `CLOUDFLARE_API_TOKEN`, using the local mailbox and stand-in content reader.

`.env` is local development only: never commit it and never upload it. In production, each non-`VITE_*` key in `env.ts` is a Worker secret set with `vp exec void secret put`; the plaintext `vars` in `cloudflare-environments.ts` stay as the native config exception (site key, sender, URLs). Server code intentionally keeps its injected domain-port `Env` shape (`worker-env.d.ts`) — native Cloudflare env access per target, not a `void/env` refactor.

## Scripts

```sh
vp run ready              # full offline CI gate (check, tokens, tooling, Vitest, build, migrate, Playwright + axe)
vp check                  # format, lint, and type check (vp check --fix to fix)
vp run check:tokens       # every colour and size is a token from src/styles.css
vp test                   # Vitest in the Workers runtime, on local D1 and R2
vp run test:tooling       # node:test checks for the repo's own scripts
vp run test:smoke         # Playwright + axe against the built preview server (vp preview)
vp run db:generate        # a migration from src/domain/schema.ts
vp run db:migrate:local   # void db migrate (local D1)
vp run deploy:staging     # WORKER_TARGET=staging void deploy --platform cloudflare
vp run deploy:production  # WORKER_TARGET=production void deploy --platform cloudflare
vp run admin:setup you@example.com [--env staging|production]   # the first Admin
```

CI (`.github/workflows/check.yml`) runs `vp run ready` offline on every pull request and push to `main`, uploading Playwright traces on failure, then promotes `main` through `deploy-staging` → manual-approval `deploy-production`.

## Architecture

Every rule lives in `src/domain`, built from sections with exactly seven ports: D1, R2, Images, a clock, a content reader, a payment adapter, and a mailer (ADR 0017, ADR 0018).

- **Clocks** are rows in `due_clocks`; the every-minute cron runs the due ones, each once, however late.
- **Money** is append-only `ledger_entries`, written in one D1 batch per event.
- **Payments** use the fake adapter (`src/domain/fakes/payments.ts`) in every environment: no money moves at launch.
- **Sign-in** is better-auth inside the `accounts` section, never mounted as HTTP. Server functions validate inputs with Zod and check Turnstile and the `IP_LIMIT` rate limit before a command runs.
- **Admins** sign in with an Email code (ADR 0015); every decision and logged read goes to `audit_log` in the same batch.
- **Queues** are the Admin's eight, each item kind declared with `defineQueueItemKind` (`src/domain/queues.ts`).
- **Tells** are `notices` rows written with the event; their email goes after the commit, retried by the cron.

Tests drive the module through `tests/support/harness.ts`: real local D1 and R2 (via `@cloudflare/vitest-plugin` `miniflare`), with a fake clock, content reader, payment adapter, and mailer.

## Deploying & Backups

GitHub Actions deploys from `main` (push or manual `workflow_dispatch`) through `deploy-staging` → `deploy-production` (manual reviewer approval in the `production` environment), both guarded by tip-of-`main` checks and non-cancelling concurrency. Weekly GPG-encrypted D1 backups are configured in [`.github/workflows/backup.yml`](.github/workflows/backup.yml).

See [`docs/operations.md`](docs/operations.md) for Cloudflare setup, `void.lock.json` production reconciliation, GPG restore instructions, Time Travel recovery (`vp exec void db restore --bookmark`), and accepted risks.

## UI

shadcn/ui is set up as **base-nova** (`components.json`); `recharts` stays pinned at `3.10.1` as shadcn's chart requires. Add a component with `vp exec shadcn add <name>` (the installed CLI, not `@latest`). Forms are TanStack Form on shadcn's Field (`src/components/form.tsx`); pages load through route loaders and reload after each action.
