import { describe, expect, test, vi } from "vite-plus/test";
import { createDomain } from "@/domain";
import { visitor } from "@/domain/shared/actor";
import { configFromEnv, parseBetterAuthSecrets, portsFromEnv } from "@/worker/ports";
import { passesTurnstile } from "@/worker/turnstile";
import { createHarness, TEST_CONFIG } from "../support/harness";

describe("passesTurnstile", () => {
  const env = { TURNSTILE_SECRET_KEY: "test-secret" } as Env;

  test("rejects missing tokens without calling siteverify", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    try {
      expect(await passesTurnstile(env, undefined, "127.0.0.1")).toBe(false);
      expect(await passesTurnstile(env, "", "127.0.0.1")).toBe(false);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  test("returns true only when siteverify responds OK with success: true", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    try {
      fetchSpy.mockResolvedValueOnce(new Response("server error", { status: 500 }));
      expect(await passesTurnstile(env, "tok-1", "127.0.0.1")).toBe(false);

      fetchSpy.mockResolvedValueOnce(
        new Response(JSON.stringify({ success: false }), { status: 200 }),
      );
      expect(await passesTurnstile(env, "tok-2", "127.0.0.1")).toBe(false);

      fetchSpy.mockResolvedValueOnce(
        new Response(JSON.stringify({ success: true }), { status: 200 }),
      );
      expect(await passesTurnstile(env, "tok-3", "127.0.0.1")).toBe(true);
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

describe("parseBetterAuthSecrets and configFromEnv", () => {
  const baseEnv = {
    ENVIRONMENT: "production",
    APP_URL: "https://artisanconnect.co.za",
    PAYOUT_RUN_TIME: "09:00",
    PAYMENTS_WEBHOOK_SECRET: "webhook-secret",
  } as Env;

  test("parses versioned BETTER_AUTH_SECRETS and rejects malformed or duplicate versions", () => {
    expect(
      parseBetterAuthSecrets(
        "2:newest-secret-value-at-least-32-chars,1:older-secret-value-at-least-32-chars",
      ),
    ).toEqual([
      { version: 2, value: "newest-secret-value-at-least-32-chars" },
      { version: 1, value: "older-secret-value-at-least-32-chars" },
    ]);

    expect(() => parseBetterAuthSecrets("not-a-pair")).toThrow(/expected <version>:<secret>/);
    expect(() => parseBetterAuthSecrets("v2:secret")).toThrow(/non-negative integer/);
    expect(() => parseBetterAuthSecrets("1:first,1:duplicate")).toThrow(/Duplicate version/);
  });

  test("prefers BETTER_AUTH_SECRETS while keeping BETTER_AUTH_SECRET fallback", () => {
    const rotated = configFromEnv({
      ...baseEnv,
      BETTER_AUTH_SECRETS:
        "2:new-key-value-32-characters-long!!,1:old-key-value-32-characters-long!!",
      BETTER_AUTH_SECRET: "legacy-key-value-32-characters-long!",
    });
    expect(rotated.authSecrets).toEqual([
      { version: 2, value: "new-key-value-32-characters-long!!" },
      { version: 1, value: "old-key-value-32-characters-long!!" },
    ]);
    expect(rotated.authSecret).toBe("legacy-key-value-32-characters-long!");

    const legacyOnly = configFromEnv({
      ...baseEnv,
      BETTER_AUTH_SECRET: "legacy-key-value-32-characters-long!",
    });
    expect(legacyOnly.authSecrets).toBeUndefined();
    expect(legacyOnly.authSecret).toBe("legacy-key-value-32-characters-long!");

    expect(() => configFromEnv({ ...baseEnv })).toThrow(/BETTER_AUTH_SECRETS/);
  });

  test("configures host-safe Better Auth allowlists for preview, staging, and production", () => {
    const preview = configFromEnv({
      ...baseEnv,
      ENVIRONMENT: "preview",
      BETTER_AUTH_SECRETS: "1:preview-secret-value-at-least-32-chars",
    });
    expect(preview.allowedAuthHosts).toEqual([
      "artisanconnect.co.za",
      "*-artisanconnect-production.*.workers.dev",
    ]);
    expect(preview.trustedAuthOrigins).toEqual([
      "https://artisanconnect.co.za",
      "https://*-artisanconnect-production.*.workers.dev",
    ]);

    const staging = configFromEnv({
      ...baseEnv,
      ENVIRONMENT: "staging",
      APP_URL: "https://artisanconnect-staging.weathered-shadow-5138.workers.dev",
      BETTER_AUTH_SECRETS: "1:staging-secret-value-at-least-32-chars",
    });
    expect(staging.allowedAuthHosts).toEqual([
      "artisanconnect-staging.weathered-shadow-5138.workers.dev",
    ]);
    expect(staging.trustedAuthOrigins).toEqual([
      "https://artisanconnect-staging.weathered-shadow-5138.workers.dev",
    ]);
  });

  test("uses offline local content reader when AI binding is absent", async () => {
    const h = await createHarness();
    const ports = portsFromEnv({
      ...baseEnv,
      ENVIRONMENT: "local",
      DB: h.db,
      R2: h.files,
      IMAGES: h.images,
      AI: undefined,
    } as Env);
    const verdict = await ports.contentReader.read({
      text: "hello",
      photos: [],
      context: { kind: "before-payment" },
    });
    expect(verdict.kind).toBe("cannot-run");
  });
});

describe("domain boundaries and Better Auth secret rotation", () => {
  test("regions.adminList refuses non-admin viewers and serves admins", async () => {
    const h = await createHarness();
    expect(await h.domain.regions.adminList(visitor)).toBeNull();
    const admin = await h.given.admin();
    const list = await h.domain.regions.adminList(admin.actor);
    expect(list).not.toBeNull();
    expect(list!.length).toBeGreaterThan(0);
  });

  test("supports Better Auth versioned secrets and dynamic allowedHosts on sign-up and sign-in", async () => {
    const h = await createHarness();
    const v1 = { version: 1, value: "key-v1-secret-material-that-is-over-32-characters" };
    const v2 = { version: 2, value: "key-v2-secret-material-that-is-over-32-characters" };

    const domainV1 = createDomain(h.ports, {
      ...TEST_CONFIG,
      authSecret: v1.value,
      authSecrets: [v1],
      allowedAuthHosts: ["artisanconnect.test", "*-artisanconnect-production.*.workers.dev"],
      trustedAuthOrigins: [
        "https://artisanconnect.test",
        "https://*-artisanconnect-production.*.workers.dev",
      ],
    });

    const rules = await domainV1.marketplaceRules.current(visitor);
    const signedUp = await domainV1.accounts.signUp(visitor, {
      kind: "client",
      name: "Naledi Khumalo",
      email: "naledi@example.test",
      password: "strong-password-123",
      rulesVersion: rules.version,
      consentsToDataUse: true,
    });
    expect(signedUp.ok).toBe(true);
    const sent = h.mailer.sentTo("naledi@example.test").at(-1);
    const code = sent?.text.match(/\b\d{6}\b/)?.[0];
    expect(code).toBeTruthy();
    const confirmed = await domainV1.accounts.confirmEmail(visitor, {
      email: "naledi@example.test",
      code: code!,
      ip: "198.51.100.1",
    });
    expect(confirmed.ok).toBe(true);
    if (!confirmed.ok) throw new Error(confirmed.refusal.message);

    const v1Cookie = confirmed.value.cookies.map((c) => c.split(";")[0]).join("; ");
    const whoV1 = await domainV1.accounts.whoIs(visitor, { cookie: v1Cookie });
    expect(whoV1.actor.kind).toBe("client");

    // Rotating to v2 signs new sessions with v2 while keeping v1 in Better Auth's secretConfig.
    const domainV2 = createDomain(h.ports, {
      ...TEST_CONFIG,
      authSecret: v1.value,
      authSecrets: [v2, v1],
      allowedAuthHosts: ["artisanconnect.test", "*-artisanconnect-production.*.workers.dev"],
      trustedAuthOrigins: [
        "https://artisanconnect.test",
        "https://*-artisanconnect-production.*.workers.dev",
      ],
    });
    const signedInV2 = await domainV2.accounts.signIn(visitor, {
      email: "naledi@example.test",
      password: "strong-password-123",
      ip: "198.51.100.1",
    });
    expect(signedInV2.ok).toBe(true);
    if (!signedInV2.ok) throw new Error(signedInV2.refusal.message);
    const v2Cookie = signedInV2.value.cookies.map((c) => c.split(";")[0]).join("; ");
    const whoV2 = await domainV2.accounts.whoIs(visitor, { cookie: v2Cookie });
    expect(whoV2.actor.kind).toBe("client");
  });
});
