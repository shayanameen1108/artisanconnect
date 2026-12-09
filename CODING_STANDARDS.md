# Coding standards

The judgement calls a reviewer checks. Mechanical formatting, linting (including the rule that pages and components import no domain rule), type checking, token rules (`scripts/check-tokens.mjs`), Vitest, production build, and `cf deploy --prebuilt --dry-run` run via `vp run ready`, alongside local D1 migrations, preview/staging dry-runs, and Playwright smoke tests in CI (`.github/workflows/check.yml`).

## Sources of truth

Check [`AGENTS.md`](AGENTS.md) guardrails first, then #111, [`docs/adr/`](docs/adr/), [`GLOSSARY.md`](GLOSSARY.md), and sub-issues. Code is never one. Name things with the glossary's terms and none of its _Avoid_ words. A change that contradicts an ADR, or a money, fee, or clock rule, waits for approval.

## Stack first

Use Cloudflare (`cf@1.0.0`, Workers, D1, R2, Images, Workers AI, Turnstile, Rate Limiting, Email Sending, Cron), TanStack (Start, Router, Form), shadcn, and Drizzle before writing code or adding a library. Custom code that stays carries a one-line comment explaining why the stack cannot do it. A package a shadcn component imports as written stays while that component does, even where the stack has another way (`next-themes`, which shadcn's Sonner reads).

## Design

- shadcn first: a component shadcn has is added with its CLI and used as written; it changes only through the tokens in `src/styles.css` and its variants.
- Work photos on a Profile are a grid, so every photo is on the page. A carousel hides them.
- Type in one scale: a page's title `text-2xl`, a section's `text-lg`, both weight 600; numbers and money in tabular figures.
- A link that goes to a page is a link. A button is the one action on the screen. A row of buttons that only navigate is a list of links.
- Copy lives in `src/web/copy.ts`, in the glossary's words.
- One primary action a screen; money as lines; a deadline as a date and a countdown; a loading, an empty, and an error state for every list.
- Every public and account screen is usable on a `320px` phone viewport and in dark mode.

## Shape

- Every rule lives in `src/domain`. A server function validates inputs (Zod) and passes the request to it; the cron handler (`src/server.ts`) and webhook route delegate directly to it.
- A command takes the acting party first and returns the new state or a typed refusal. Permission checks live inside `src/domain`.
- A projection may add a sum of what its viewer can already read (a count per rating); anything else new a viewer sees waits for approval.
- An abstraction earns its place by removing duplication in three or more places.
- Config states only what differs from a default.
- A write that depends on what a command read carries that condition into its batch (`WHERE state = …`), or a trigger guards it.
- Log errors with `console.error` and auth/refusal warnings with `console.warn` using one structured object (`{ what, ...ids, error }`) for Cloudflare Workers Logs. Never silently swallow R2 deletion failures during cleanup or POPIA erasure.

## Data and migrations

Every D1 migration must work with the live code, because a deploy applies migrations before the new Worker goes live and rollbacks do not reverse them. Add a column or table first, deploy code that uses it, and drop the old one in a later deploy. Destructive changes (drop, rename, tightening constraint on existing rows) take two deploys. See [migration recovery](docs/operations.md#recover-from-a-failed-d1-migration) if a migration fails.

## Tests

- Drive public commands and queries, and assert what a party can observe: projections, refusals, Tells, emails, and money from the ledger.
- Never read tables or private functions, test a fake or a framework, or re-assert a type.
- Near-duplicates become one table-driven test.
- Playwright smoke tests run offline against the built preview server (`vp run build:local` + `vp preview`), covering sign-up, Hire, Approval, unauthenticated redirects, and `@axe-core/playwright` across light, dark, and `320px` phone viewports. Close every extra `browser.newContext()` in `try/finally`.

## Commits

One concern per commit, and `vp run ready` passes after each.
