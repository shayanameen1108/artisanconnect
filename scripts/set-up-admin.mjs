// Makes the first Admin (ADR 0015). Once there is one, it refuses.
import { readFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { runnerImport } from "vite-plus";
import { withWorkerModule } from "./worker-module.mjs";

const root = path.resolve(import.meta.dirname, "..");
const resources = JSON.parse(readFileSync(path.join(root, "cloudflare.resources.json"), "utf8"));
const args = process.argv.slice(2);
const { values, positionals } = parseArgs({
  // `vp run admin:setup -- …` passes its "--" on.
  args: args[0] === "--" ? args.slice(1) : args,
  allowPositionals: true,
  options: { env: { type: "string" } },
});
const [email] = positionals;
const environment = values.env;
if (!email || (environment && !["staging", "production"].includes(environment))) {
  console.error("Usage: vp run admin:setup <email> [--env staging|production]");
  process.exit(1);
}

/** Minimal D1Database shim over Cloudflare's D1 REST API for one-off remote admin bootstrap. */
function remoteD1(accountId, databaseId, apiToken) {
  const queryEndpoint = `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${databaseId}/query`;

  async function execute(sql, params = []) {
    const response = await fetch(queryEndpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ sql, params }),
    });
    const payload = await response.json();
    if (!response.ok || !payload.success) {
      throw new Error(`D1 REST query failed: ${JSON.stringify(payload.errors ?? payload)}`);
    }
    return payload.result[0];
  }

  function statement(sql, bound = []) {
    return {
      bind(...params) {
        return statement(sql, params);
      },
      async all() {
        return execute(sql, bound);
      },
      async first(col) {
        const res = await execute(sql, bound);
        const row = res.results?.[0] ?? null;
        if (!row) return null;
        return col ? row[col] : row;
      },
      async raw() {
        const res = await execute(sql, bound);
        return (res.results ?? []).map((row) => Object.values(row));
      },
      async run() {
        return execute(sql, bound);
      },
      _sql: sql,
      _params: bound,
    };
  }

  return {
    prepare(sql) {
      return statement(sql);
    },
    async batch(statements) {
      const results = [];
      for (const stmt of statements) {
        results.push(await execute(stmt._sql, stmt._params));
      }
      return results;
    },
  };
}

function report(result, appUrl) {
  if (!result.ok) {
    console.error(result.refusal.message);
    process.exitCode = 1;
  } else {
    const signIn = new URL("/admin/sign-in", appUrl).href;
    console.log(
      `${result.value.email} is the first Admin. Sign in with an Email code at ${signIn}`,
    );
  }
}

if (!environment) {
  await withWorkerModule(path.join(root, "src/worker/set-up-admin.ts"), async (module, env) => {
    report(await module.setUpFirstAdmin(env, email), env.APP_URL);
  });
} else {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const apiToken = process.env.CLOUDFLARE_API_TOKEN?.trim();
  if (!accountId || !apiToken) {
    console.error("Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN for remote admin setup.");
    process.exit(1);
  }
  const databaseId = environment === "staging" ? resources.stagingD1Id : resources.productionD1Id;
  const appUrl =
    environment === "staging" ? resources.stagingUrl : `https://${resources.customDomain}`;
  const env = {
    ENVIRONMENT: environment,
    APP_URL: appUrl,
    MAIL_FROM: "ArtisanConnect <noreply@mail.artisanconnect.co.za>",
    PAYOUT_RUN_TIME: "09:00",
    PAYMENTS_WEBHOOK_SECRET: "admin-setup-unused",
    DB: remoteD1(accountId, databaseId, apiToken),
  };
  const { module } = await runnerImport(path.join(root, "src/worker/set-up-admin.ts"), {
    configFile: false,
    logLevel: "error",
    resolve: { tsconfigPaths: true },
  });
  report(await module.setUpFirstAdmin(env, email), appUrl);
}
