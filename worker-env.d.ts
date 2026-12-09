// Runtime Worker secrets (configured via `cf workers secrets` in deployed
// environments and `.env` / `.dev.vars` locally). Merged with generated
// `.cloudflare/types/index.d.ts` bindings from `cloudflare.config.ts`.
declare namespace Cloudflare {
  interface Env {
    BETTER_AUTH_SECRETS?: string;
    BETTER_AUTH_SECRET?: string;
    TURNSTILE_SECRET_KEY: string;
    PAYMENTS_WEBHOOK_SECRET: string;
  }
}

interface Env extends Cloudflare.Env {}
