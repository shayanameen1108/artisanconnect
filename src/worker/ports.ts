import type {
  AuthSecretVersion,
  ContentReader,
  DomainConfig,
  Email,
  Mailer,
  Ports,
} from "@/domain";
import { createDomain } from "@/domain";
import { createScheduledSystem } from "@/domain/scheduled";
import { createStoredFakePayments } from "@/domain/fakes/payments";
import cloudflareResources from "../../cloudflare.resources.json" with { type: "json" };
import { workersAiContentReader } from "./content-reader";
import { d1FakePaymentsStore } from "./fake-payments";

const PREVIEW_HOST_PATTERN = `*-${cloudflareResources.workerName}.*.workers.dev`;

/** The domain module, built from the Worker's bindings. */
export function domainFromEnv(env: Env) {
  return createDomain(portsFromEnv(env), configFromEnv(env));
}

/** Scheduled clock/payout runners, built from the Worker's bindings without loading better-auth. */
export function scheduledSystemFromEnv(env: Env) {
  return createScheduledSystem(portsFromEnv(env), configFromEnv(env));
}

/** The domain's ports, from the Worker's bindings. */
export function portsFromEnv(env: Env): Ports {
  const local = env.ENVIRONMENT === "local";
  return {
    db: env.DB,
    files: env.R2,
    images: env.IMAGES,
    clock: { now: () => new Date() },
    // Local: AI is omitted from the local Worker config so vp dev/preview/ready
    // run offline without a Cloudflare token. Items Hold — same as when AI is down.
    contentReader: local || !env.AI ? localContentReader : workersAiContentReader(env.AI),
    payments: fakePaymentsFromEnv(env),
    mailer: local ? localMailbox : cloudflareMailer(env),
  };
}

/**
 * Parses Better Auth's versioned `BETTER_AUTH_SECRETS` format:
 * `<version>:<secret>,<version>:<secret>` where `<version>` is a non-negative integer.
 */
export function parseBetterAuthSecrets(raw: string): AuthSecretVersion[] {
  const entries = raw
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  if (entries.length === 0) {
    throw new Error("BETTER_AUTH_SECRETS must contain at least one <version>:<secret> entry");
  }
  const seen = new Set<number>();
  return entries.map((entry, index) => {
    const colon = entry.indexOf(":");
    if (colon <= 0) {
      throw new Error(
        `Invalid BETTER_AUTH_SECRETS entry at position ${index + 1}: expected <version>:<secret>`,
      );
    }
    const versionText = entry.slice(0, colon).trim();
    const value = entry.slice(colon + 1).trim();
    const version = Number(versionText);
    if (!Number.isInteger(version) || version < 0 || String(version) !== versionText) {
      throw new Error(
        `Invalid version "${versionText}" in BETTER_AUTH_SECRETS: expected a non-negative integer`,
      );
    }
    if (!value) {
      throw new Error(`Empty secret value for version ${version} in BETTER_AUTH_SECRETS`);
    }
    if (seen.has(version)) {
      throw new Error(`Duplicate version ${version} in BETTER_AUTH_SECRETS`);
    }
    seen.add(version);
    return { version, value };
  });
}

function authHostAllowlists(env: Env): {
  allowedAuthHosts: string[];
  trustedAuthOrigins: string[];
} {
  const parsed = new URL(env.APP_URL);
  const allowedAuthHosts = [parsed.host];
  const trustedAuthOrigins = [parsed.origin];
  if (env.ENVIRONMENT === "preview") {
    allowedAuthHosts.push(PREVIEW_HOST_PATTERN);
    trustedAuthOrigins.push(`${parsed.protocol}//${PREVIEW_HOST_PATTERN}`);
  }
  return { allowedAuthHosts, trustedAuthOrigins };
}

/** Setting up the first Admin signs no session in, so it passes an empty secret. */
export function configFromEnv(env: Env, authSecretOverride?: string): DomainConfig {
  const { allowedAuthHosts, trustedAuthOrigins } = authHostAllowlists(env);

  if (authSecretOverride !== undefined) {
    return {
      appUrl: env.APP_URL,
      authSecret: authSecretOverride,
      allowedAuthHosts,
      trustedAuthOrigins,
      payoutRunTime: env.PAYOUT_RUN_TIME,
    };
  }

  const rawSecrets = env.BETTER_AUTH_SECRETS?.trim();
  const legacySecret = env.BETTER_AUTH_SECRET?.trim() ?? "";
  const authSecrets = rawSecrets ? parseBetterAuthSecrets(rawSecrets) : undefined;
  const authSecret = legacySecret || authSecrets?.[0]?.value || "";
  if (!authSecret && !authSecrets) {
    throw new Error("Set the BETTER_AUTH_SECRETS (or legacy BETTER_AUTH_SECRET) secret");
  }

  return {
    appUrl: env.APP_URL,
    authSecret,
    ...(authSecrets ? { authSecrets } : {}),
    allowedAuthHosts,
    trustedAuthOrigins,
    payoutRunTime: env.PAYOUT_RUN_TIME,
  };
}

/**
 * Launch money is fake in every environment (#111). Its state is kept in D1,
 * so its checkout page finds a collection whichever isolate opened it.
 */
export function fakePaymentsFromEnv(env: Env) {
  if (!env.PAYMENTS_WEBHOOK_SECRET) throw new Error("Set the PAYMENTS_WEBHOOK_SECRET secret");
  return createStoredFakePayments({
    store: d1FakePaymentsStore(env.DB),
    webhookSecret: env.PAYMENTS_WEBHOOK_SECRET,
  });
}

/** Cloudflare Email Sending, outbound only. */
function cloudflareMailer(env: Env): Mailer {
  return {
    async send(email) {
      await env.SEND_EMAIL.send({ from: env.MAIL_FROM, ...email });
    },
  };
}

/**
 * Locally, email goes nowhere: the newest stays in this isolate's memory, for
 * the /dev/mail page to show (Email codes included).
 */
export const localMail: Email[] = [];
const localMailbox: Mailer = {
  async send(email) {
    localMail.unshift(email);
    localMail.length = Math.min(localMail.length, 50);
  },
};

/** Local stand-in: file reads are empty; the verdict cannot run, so items Hold. */
const localContentReader: ContentReader = {
  async readPhoto() {
    return "";
  },
  async transcribe() {
    return "";
  },
  async readPdf() {
    return [];
  },
  async read() {
    return { kind: "cannot-run", reason: "Workers AI is not used locally." };
  },
};
