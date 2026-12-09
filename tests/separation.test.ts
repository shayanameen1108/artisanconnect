import { afterEach, describe, expect, test } from "vite-plus/test";
import cloudflareConfig, {
  CUSTOM_DOMAIN,
  LOCAL_D1_ID,
  LOCAL_R2_BUCKET,
  PRODUCTION_D1_ID,
  PRODUCTION_R2_BUCKET,
  STAGING_D1_ID,
  STAGING_R2_BUCKET,
  STAGING_WORKER_NAME,
  WORKER_NAME,
} from "../cloudflare.config";
import { createDomain, type Ports } from "@/domain";
import { createHarness, TEST_CONFIG } from "./support/harness";

// ADR 0018: this product does not know EcoBuiltConnect. There is no path to or
// from it because the module's ports and the Worker's bindings are exactly
// the ones ADR 0017 names, and nothing else exists that could become a path.
// An allowlist, never a denylist: a denylist would itself be knowledge of the
// other product.

const ISOLATION_ENV_KEYS = [
  "CLOUDFLARE_PREVIEW_D1_ID",
  "CLOUDFLARE_PREVIEW_R2_BUCKET",
  "CLOUDFLARE_PREVIEW_APP_URL",
  "CLOUDFLARE_PREVIEW_TURNSTILE_SITE_KEY",
  "CLOUDFLARE_STAGING_D1_ID",
  "CLOUDFLARE_STAGING_R2_BUCKET",
] as const;

afterEach(() => {
  for (const key of ISOLATION_ENV_KEYS) {
    delete process.env[key];
  }
});

function resolveWorker(ctx: { mode: string | undefined; isPreview: boolean }) {
  return cloudflareConfig(ctx).worker;
}

function bindingNamesByKind(worker: ReturnType<typeof resolveWorker>) {
  const textVars: string[] = [];
  const secretVars: string[] = [];
  const serviceBindings: string[] = [];
  for (const [key, binding] of Object.entries(worker.env)) {
    if (!binding) continue;
    if (binding.type === "text") {
      textVars.push(key);
    } else if (binding.type === "secret") {
      secretVars.push(key);
    } else {
      serviceBindings.push(key);
    }
  }
  return {
    textVars: textVars.sort(),
    secretVars: secretVars.sort(),
    serviceBindings: serviceBindings.sort(),
  };
}

describe("the domain module", () => {
  test("cannot be built with any other port", async () => {
    const { ports } = await createHarness();

    expect(() => createDomain({ ...ports, importer: {} } as Ports, TEST_CONFIG)).toThrow(
      /exactly the ports/,
    );
  });
});

describe("the Worker (cloudflare.config.ts)", () => {
  const modes = [
    ["local", { mode: "local", isPreview: false }],
    ["test", { mode: "test", isPreview: false }],
    ["preview", { mode: "preview", isPreview: true }],
    ["staging", { mode: "staging", isPreview: false }],
    ["production", { mode: "production", isPreview: false }],
  ] as const;

  test.each(modes)(
    "binds exactly ADR 0017 bindings in %s (with Workers AI scoped to deployed targets)",
    (name, ctx) => {
      const worker = resolveWorker(ctx);
      const { serviceBindings, textVars, secretVars } = bindingNamesByKind(worker);
      const expectedBindings =
        name === "local" || name === "test"
          ? ["DB", "IMAGES", "IP_LIMIT", "R2", "SEND_EMAIL"]
          : ["AI", "DB", "IMAGES", "IP_LIMIT", "R2", "SEND_EMAIL"];

      expect(serviceBindings).toEqual(expectedBindings);
      expect(secretVars).toEqual([
        "BETTER_AUTH_SECRET",
        "PAYMENTS_WEBHOOK_SECRET",
        "TURNSTILE_SECRET_KEY",
      ]);
      expect(textVars).toEqual([
        "APP_URL",
        "ENVIRONMENT",
        "MAIL_FROM",
        "PAYOUT_RUN_TIME",
        "TURNSTILE_SITE_KEY",
      ]);
    },
  );

  test("preserves live production and staging identities and isolates every target's D1 and R2", () => {
    const local = resolveWorker({ mode: "local", isPreview: false });
    const preview = resolveWorker({ mode: "preview", isPreview: true });
    const staging = resolveWorker({ mode: "staging", isPreview: false });
    const production = resolveWorker({ mode: "production", isPreview: false });

    expect(production.name).toBe(WORKER_NAME);
    expect(production.domains).toEqual([CUSTOM_DOMAIN]);
    expect(production.workersDev).toBe(false);
    expect(production.previewUrls).toBe(false);
    expect(production.env.DB).toMatchObject({ id: PRODUCTION_D1_ID });
    expect(production.env.R2).toMatchObject({ name: PRODUCTION_R2_BUCKET });

    expect(staging.name).toBe(STAGING_WORKER_NAME);
    expect(staging.workersDev).toBe(true);
    expect(staging.previewUrls).toBe(false);
    expect(staging.env.DB).toMatchObject({ id: STAGING_D1_ID });
    expect(staging.env.R2).toMatchObject({ name: STAGING_R2_BUCKET });

    expect(local.env.DB).toMatchObject({ id: LOCAL_D1_ID });
    expect(local.env.R2).toMatchObject({ name: LOCAL_R2_BUCKET });

    const d1Names = [local, preview, staging, production].map((w) => w.env.DB.name);
    const r2Names = [local, preview, staging, production].map((w) => w.env.R2.name);
    expect(new Set(d1Names).size).toBe(4);
    expect(new Set(r2Names).size).toBe(4);
  });

  test("never points preview APP_URL at the production custom domain", () => {
    const defaultPreview = resolveWorker({ mode: "preview", isPreview: true });
    expect(defaultPreview.env.APP_URL).toMatchObject({
      type: "text",
      value: `https://preview-${WORKER_NAME}.workers.dev`,
    });
    expect(defaultPreview.env.APP_URL.value).not.toContain(CUSTOM_DOMAIN);

    process.env.CLOUDFLARE_PREVIEW_APP_URL =
      "https://pr-42-artisanconnect-production.example.workers.dev";
    const explicitPreview = resolveWorker({ mode: "preview", isPreview: true });
    expect(explicitPreview.env.APP_URL).toMatchObject({
      type: "text",
      value: "https://pr-42-artisanconnect-production.example.workers.dev",
    });
  });

  test.each([
    [
      "preview -> production D1",
      { mode: "preview", isPreview: true },
      "CLOUDFLARE_PREVIEW_D1_ID",
      PRODUCTION_D1_ID,
      /Preview deployments cannot bind to the production D1/,
    ],
    [
      "preview -> production R2",
      { mode: "preview", isPreview: true },
      "CLOUDFLARE_PREVIEW_R2_BUCKET",
      PRODUCTION_R2_BUCKET,
      /Preview deployments cannot bind to the production R2/,
    ],
    [
      "preview -> staging D1",
      { mode: "preview", isPreview: true },
      "CLOUDFLARE_PREVIEW_D1_ID",
      STAGING_D1_ID,
      /Preview deployments cannot bind to the staging D1/,
    ],
    [
      "preview -> staging R2",
      { mode: "preview", isPreview: true },
      "CLOUDFLARE_PREVIEW_R2_BUCKET",
      STAGING_R2_BUCKET,
      /Preview deployments cannot bind to the staging R2/,
    ],
    [
      "staging -> production D1",
      { mode: "staging", isPreview: false },
      "CLOUDFLARE_STAGING_D1_ID",
      PRODUCTION_D1_ID,
      /Staging deployments cannot bind to the production D1/,
    ],
    [
      "staging -> production R2",
      { mode: "staging", isPreview: false },
      "CLOUDFLARE_STAGING_R2_BUCKET",
      PRODUCTION_R2_BUCKET,
      /Staging deployments cannot bind to the production R2/,
    ],
  ] as const)("refuses %s resource binding collision", (_label, ctx, envKey, value, pattern) => {
    process.env[envKey] = value;
    expect(() => resolveWorker(ctx)).toThrow(pattern);
  });

  test("omits string entrypoint in test mode and uses ./src/server.ts otherwise", () => {
    expect(resolveWorker({ mode: "test", isPreview: false }).entrypoint).toBeUndefined();
    expect(resolveWorker({ mode: "production", isPreview: false }).entrypoint).toBe(
      "./src/server.ts",
    );
    expect(resolveWorker({ mode: "staging", isPreview: false }).entrypoint).toBe("./src/server.ts");
    expect(resolveWorker({ mode: "preview", isPreview: true }).entrypoint).toBe("./src/server.ts");
  });

  test("keeps Workers Logs, reports errors to Workers Issues, and runs due clocks every minute", () => {
    const production = resolveWorker({ mode: "production", isPreview: false });
    expect(production.observability).toEqual({ enabled: true, issues: { enabled: true } });
    expect(production.triggers).toEqual([{ type: "scheduled", schedule: "* * * * *" }]);
    expect(sources["../src/server.ts"]).toMatch(/async scheduled\(/);
  });
});

// Every host the code names, read from the source itself.
const sources = import.meta.glob<string>("../src/**/*.{ts,tsx}", {
  query: "?raw",
  import: "default",
  eager: true,
});

describe("the code", () => {
  test("keeps the domain able to be read by web, but never the other way", () => {
    const offenders = Object.entries(sources)
      .filter(
        ([path, text]) =>
          path.startsWith("../src/domain/") &&
          /from\s+"(?:@\/web\/|\.{1,2}\/[^"]*\bweb\/)/.test(text),
      )
      .map(([path]) => path);
    expect(offenders).toEqual([]);
  });

  test("reaches no host but Cloudflare's own", () => {
    const hosts = new Set(
      Object.values(sources).flatMap((text) =>
        [...text.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)].map((match) => match[1]!.toLowerCase()),
      ),
    );
    // sitemaps.org is the sitemap's XML namespace, which is never fetched.
    expect([...hosts].sort()).toEqual(["challenges.cloudflare.com", "www.sitemaps.org"]);
  });
});
