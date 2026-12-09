// Creates a gitignored root `.env` from `docs/local.env.example` with fresh
// random local secrets when one does not already exist, so `vp run test:smoke`
// and local dev run offline on a clean checkout without manual setup.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const envPath = path.join(root, ".env");
const devVarsPath = path.join(root, ".dev.vars");

if (!existsSync(envPath)) {
  const example = readFileSync(path.join(root, "docs/local.env.example"), "utf8");
  const secret = () => randomBytes(32).toString("base64");
  const authSecret = secret();
  let populated = example
    .replace(/^BETTER_AUTH_SECRETS=.*$/m, `BETTER_AUTH_SECRETS=1:${authSecret}`)
    .replace(/^BETTER_AUTH_SECRET=.*$/m, `BETTER_AUTH_SECRET=${authSecret}`)
    .replace(/^PAYMENTS_WEBHOOK_SECRET=.*$/m, `PAYMENTS_WEBHOOK_SECRET=${secret()}`);
  if (!/^BETTER_AUTH_SECRET=/m.test(populated)) {
    populated += `\nBETTER_AUTH_SECRET=${authSecret}\n`;
  }
  writeFileSync(envPath, populated, { mode: 0o600 });
}

// @cloudflare/vite-plugin@2.0.0 loads local Worker runtime secrets from `.dev.vars`
// during `vp dev` and `vp preview`. Mirror `.env` into `.dev.vars` when absent.
if (!existsSync(devVarsPath)) {
  writeFileSync(devVarsPath, readFileSync(envPath, "utf8"), { mode: 0o600 });
}
