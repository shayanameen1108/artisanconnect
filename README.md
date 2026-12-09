# ArtisanConnect

A marketplace for hiring verified Artisans in Cape Town: TanStack Start on Cloudflare Workers (`cf@1.0.0`), with D1, R2, Cloudflare Images, Workers AI, Cloudflare Email Sending, and shadcn/ui (Base UI). Live at https://artisanconnect.co.za.

Each thing is written down once:

| What                      | Where                                                  |
| ------------------------- | ------------------------------------------------------ |
| What the product does     | #111 on GitHub, then `docs/adr/`                       |
| The words it uses         | `GLOSSARY.md`                                          |
| How code is judged        | `CODING_STANDARDS.md`                                  |
| What agents need          | `AGENTS.md`                                            |
| Operations & runbooks     | `docs/operations.md`                                   |
| Bindings and environments | `cloudflare.config.ts` + `cloudflare.resources.json`   |
| Secrets                   | `worker-env.d.ts` + `docs/local.env.example` -> `.env` |
| Colours, radius, and type | `src/styles.css`                                       |
| Every word the app shows  | `src/web/copy.ts`                                      |

## Setup

[Vite+](https://viteplus.dev) (`vp` `1.9.0`) runs development, builds, formatting, linting, typechecking, and Vitest using the Node pinned in `.node-version` (`26.14.0`) and `pnpm` pinned in `package.json` `devEngines` (`12.28.0`). `pnpm install` sets up `.vite-hooks/pre-commit` (`vp config`) and generates `.cloudflare/types/index.d.ts` (`cf workers types`).

```sh
curl -fsSL https://vite.plus | bash   # once per machine
vp install
vp run dev                            # creates .env if missing, applies local D1 migrations, starts http://localhost:3000; mail at /dev/mail
```

Local development and offline CI require **zero Cloudflare credentials**: `AI` is omitted in `local`/`development`/`test` modes (`cloudflare.config.ts`) and scoped strictly to deployed targets (`preview`, `staging`, `production`). When `ENVIRONMENT=local`, the Content check uses a stand-in reader (Items Hold for Admin Pre-check) and email stays in memory at `/dev/mail`.

`.env` / `.dev.vars` are local development only: never commit them. In staging and production, runtime secrets (`BETTER_AUTH_SECRETS`, `TURNSTILE_SECRET_KEY`, `PAYMENTS_WEBHOOK_SECRET`) live in GA per-Worker secrets via `pnpm cf workers secrets update`.

## Scripts

```sh
vp run ready              # offline gate: cf:types, vp check, check:tokens, vp test run, vp run build, cf deploy --prebuilt --dry-run
vp check                  # Oxfmt, Oxlint (type-aware), and TypeScript check (`vp check --fix` to fix)
vp run check:tokens       # every colour and size is a token from src/styles.css
vp test run               # Vitest in local workerd via @cloudflare/vitest-plugin@1.11.1 against cloudflare.config.ts
vp run db:migrate:local   # apply db/migrations/ to local D1 (.cloudflare/state/v3) via cf d1 migrations apply --local
vp run build              # production build (.cloudflare/output/v1)
vp run build:local        # local-mode build for vp preview / Playwright E2E
vp run build:preview      # preview build (CLOUDFLARE_PREVIEW_BUILD=true vp build --mode preview)
vp run build:staging      # staging build (vp build --mode staging)
vp run test:smoke         # offline Playwright E2E + light/dark/320px axe suite against built local preview
vp run db:generate        # generate a Drizzle SQL migration from src/domain/schema.ts
vp run admin:setup you@example.com [--env staging|production]   # create the first Admin
```

## Architecture

Every rule lives in `src/domain`, built from sections with exactly seven ports: D1, R2, Images, a clock, a content reader, a payment adapter, and a mailer (ADR 0017, ADR 0018).

- **Worker entrypoint** (`src/server.ts`) delegates HTTP requests to `@tanstack/react-start/server-entry` and the every-minute cron (`* * * * *`) to `scheduledSystemFromEnv(env)`.
- **Clocks** are rows in `due_clocks`; the every-minute cron runs due clocks, waiting refunds, disputes holding nothing, durable POPIA erasure R2 cleanups (`erasure_cleanups`), Tells emails, and daily payouts.
- **Money** is append-only `ledger_entries`, written in one D1 batch per event.
- **Payments** use the fake adapter (`src/domain/fakes/payments.ts`) in every environment at launch: no real money moves yet.
- **Sign-in** is Better Auth `1.7.30` inside `src/domain/accounts/` (never mounted as HTTP), supporting versioned key rotation (`BETTER_AUTH_SECRETS`) and host-safe `baseURL.allowedHosts` / `trustedOrigins` for PR previews and staging. Server functions enforce Turnstile and `IP_LIMIT` rate limiting before running commands.
- **Email** sends via Cloudflare Email Sending's native `SEND_EMAIL` binding from `noreply@mail.artisanconnect.co.za` on deployed environments (and in-memory `/dev/mail` locally).
- **Admins** sign in with an Email code (ADR 0015); every decision and logged read writes to `audit_log` in the same batch.
- **Queues** are the Admin's eight, each item kind declared with `defineQueueItemKind` (`src/domain/queues.ts`).

Tests drive the module through `tests/support/harness.ts`: real local Miniflare D1 and R2 via `@cloudflare/vitest-plugin@1.11.1`, with a fake clock, content reader, payment adapter, and mailer.

## Deploying & backups

GitHub Actions (`.github/workflows/check.yml`, `.github/workflows/preview-cleanup.yml`, `.github/workflows/backup.yml`) handles offline checks, isolated PR branch previews (`cf previews deploy --prebuilt`), `staging` -> required-reviewer `production` deploys (`cf d1 time-travel get-bookmark`, `cf d1 migrations apply <UUID>`, `cf deploy --prebuilt`), and daily `age`-encrypted D1 backups to a Bucket-Locked R2 bucket with weekly automated off-host `sqlite3 -bail` restore verification. See [`docs/operations.md`](docs/operations.md) for the complete inventory, secret rotation procedure, and recovery commands.

## UI

shadcn/ui is set up as **base-nova** (`components.json`); its packages stay at the versions shadcn's components ask for, so `recharts` is pinned at `3.10.1`. Add a component with `vp exec shadcn add <name>` (the installed CLI, not `@latest`); when its CLI cannot install dependencies, add them with `vp add <package>`. Forms are TanStack Form on shadcn's Field (`src/components/form.tsx`); pages load through route loaders and reload after each action.
