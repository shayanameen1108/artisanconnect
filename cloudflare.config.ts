import { bindings, defineConfig, triggers } from "cf/config";
import cloudflareResources from "./cloudflare.resources.json" with { type: "json" };

export const WORKER_NAME = cloudflareResources.workerName;
export const CUSTOM_DOMAIN = cloudflareResources.customDomain;
export const PRODUCTION_D1_ID = cloudflareResources.productionD1Id;
export const PRODUCTION_R2_BUCKET = cloudflareResources.productionR2Bucket;
export const STAGING_WORKER_NAME = cloudflareResources.stagingWorkerName;
export const STAGING_D1_ID = cloudflareResources.stagingD1Id;
export const STAGING_R2_BUCKET = cloudflareResources.stagingR2Bucket;
export const LOCAL_D1_ID = cloudflareResources.localD1Id;
export const LOCAL_R2_BUCKET = cloudflareResources.localR2Bucket;

const LOCAL_TURNSTILE_SITE_KEY = "1x00000000000000000000AA";
const STAGING_TURNSTILE_SITE_KEY = "0x4AAAAAAFU7PtdnwZ5hBIB7";
const PRODUCTION_TURNSTILE_SITE_KEY = "0x4AAAAAAFWwjRc9qeMKE8Jh";

const LOCAL_MAIL_FROM = "ArtisanConnect <no-reply@example.com>";
const DEPLOYED_MAIL_FROM = "ArtisanConnect <noreply@mail.artisanconnect.co.za>";

function assertIsolatedResources(
  target: "Preview" | "Staging",
  d1Id: string | undefined,
  r2Bucket: string,
  d1EnvVar: string,
  r2EnvVar: string,
): void {
  if (d1Id === PRODUCTION_D1_ID) {
    throw new Error(
      `${target} deployments cannot bind to the production D1 database. Set ${d1EnvVar} to a dedicated ${target.toLowerCase()} D1 UUID.`,
    );
  }
  if (r2Bucket === PRODUCTION_R2_BUCKET) {
    throw new Error(
      `${target} deployments cannot bind to the production R2 bucket. Set ${r2EnvVar} to a dedicated ${target.toLowerCase()} bucket.`,
    );
  }
  if (target === "Preview" && d1Id === STAGING_D1_ID) {
    throw new Error(
      `Preview deployments cannot bind to the staging D1 database. Set ${d1EnvVar} to a dedicated preview D1 UUID.`,
    );
  }
  if (target === "Preview" && r2Bucket === STAGING_R2_BUCKET) {
    throw new Error(
      `Preview deployments cannot bind to the staging R2 bucket. Set ${r2EnvVar} to a dedicated preview bucket.`,
    );
  }
}

export default defineConfig(({ mode, isPreview }) => {
  const preview = isPreview || mode === "preview";
  const staging = !preview && mode === "staging";
  const local =
    !preview &&
    !staging &&
    (mode === "development" || mode === "local" || mode === "e2e" || mode === "test");
  const production = !preview && !staging && !local;

  const previewD1Id = process.env.CLOUDFLARE_PREVIEW_D1_ID?.trim();
  const previewR2Bucket =
    process.env.CLOUDFLARE_PREVIEW_R2_BUCKET?.trim() || cloudflareResources.previewR2Bucket;

  const stagingD1Id = process.env.CLOUDFLARE_STAGING_D1_ID?.trim() || STAGING_D1_ID;
  const stagingR2Bucket = process.env.CLOUDFLARE_STAGING_R2_BUCKET?.trim() || STAGING_R2_BUCKET;

  if (preview) {
    assertIsolatedResources(
      "Preview",
      previewD1Id,
      previewR2Bucket,
      "CLOUDFLARE_PREVIEW_D1_ID",
      "CLOUDFLARE_PREVIEW_R2_BUCKET",
    );
  } else if (staging) {
    assertIsolatedResources(
      "Staging",
      stagingD1Id,
      stagingR2Bucket,
      "CLOUDFLARE_STAGING_D1_ID",
      "CLOUDFLARE_STAGING_R2_BUCKET",
    );
  }

  const workerName = staging
    ? STAGING_WORKER_NAME
    : local
      ? cloudflareResources.localWorkerName
      : WORKER_NAME;

  const environmentName = preview
    ? "preview"
    : staging
      ? "staging"
      : local
        ? "local"
        : "production";

  const dbBinding = preview
    ? bindings.d1(
        previewD1Id
          ? { id: previewD1Id, name: cloudflareResources.previewD1Name }
          : { name: cloudflareResources.previewD1Name },
      )
    : staging
      ? bindings.d1({
          id: stagingD1Id,
          name: cloudflareResources.stagingD1Name,
        })
      : local
        ? bindings.d1({
            id: LOCAL_D1_ID,
            name: cloudflareResources.localD1Name,
          })
        : bindings.d1({
            id: PRODUCTION_D1_ID,
            name: cloudflareResources.productionD1Name,
          });

  const r2Bucket = preview
    ? previewR2Bucket
    : staging
      ? stagingR2Bucket
      : local
        ? LOCAL_R2_BUCKET
        : PRODUCTION_R2_BUCKET;

  const rateLimit = production
    ? { namespace: "1003", simple: { limit: 20, period: 60 as const } }
    : staging
      ? { namespace: "1002", simple: { limit: 20, period: 60 as const } }
      : { namespace: "1001", simple: { limit: 100, period: 60 as const } };

  const defaultPreviewAppUrl = `https://preview-${WORKER_NAME}.workers.dev`;
  const appUrl = preview
    ? process.env.CLOUDFLARE_PREVIEW_APP_URL?.trim() || defaultPreviewAppUrl
    : staging
      ? cloudflareResources.stagingUrl
      : local
        ? "http://localhost:3000"
        : `https://${CUSTOM_DOMAIN}`;

  const turnstileSiteKey = preview
    ? process.env.CLOUDFLARE_PREVIEW_TURNSTILE_SITE_KEY?.trim() || LOCAL_TURNSTILE_SITE_KEY
    : staging
      ? STAGING_TURNSTILE_SITE_KEY
      : local
        ? LOCAL_TURNSTILE_SITE_KEY
        : PRODUCTION_TURNSTILE_SITE_KEY;

  return {
    worker: {
      name: workerName,
      // String entrypoint avoids circular Env typecheck errors under TS 6/7
      // (cloudflare/workers-sdk#17421). Omit in test mode because
      // @cloudflare/vitest-plugin boots tests directly against the test worker.
      entrypoint: mode === "test" ? undefined : "./src/server.ts",
      compatibilityDate: "2026-12-01",
      compatibilityFlags: ["nodejs_compat"],
      ...(production ? { domains: [CUSTOM_DOMAIN] } : {}),
      workersDev: !production,
      previewUrls: preview,
      observability: {
        enabled: true,
        issues: { enabled: true },
      },
      ...(preview ? {} : { triggers: [triggers.scheduled({ schedule: "* * * * *" })] }),
      env: {
        ENVIRONMENT: bindings.text(environmentName),
        MAIL_FROM: bindings.text(local ? LOCAL_MAIL_FROM : DEPLOYED_MAIL_FROM),
        APP_URL: bindings.text(appUrl),
        PAYOUT_RUN_TIME: bindings.text("09:00"),
        TURNSTILE_SITE_KEY: bindings.text(turnstileSiteKey),
        // Runtime Worker secrets (loaded from `.dev.vars` / `.env` locally;
        // managed via `cf workers secrets` in deployed environments).
        BETTER_AUTH_SECRET: bindings.secret(),
        TURNSTILE_SECRET_KEY: bindings.secret(),
        PAYMENTS_WEBHOOK_SECRET: bindings.secret(),
        DB: dbBinding,
        R2: bindings.r2({ name: r2Bucket }),
        IMAGES: bindings.images(),
        // Workers AI has no local simulation: omit in local/test modes so local
        // dev, vp test run, and offline CI run with zero Cloudflare tokens.
        AI: local ? undefined : bindings.ai(),
        SEND_EMAIL: bindings.sendEmail(),
        IP_LIMIT: bindings.rateLimit(rateLimit),
      },
    },
  };
});
