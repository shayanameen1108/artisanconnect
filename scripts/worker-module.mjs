// For commands run beside the app (E2E seeds, local admin setup) without Wrangler.
// Evaluates cloudflare.config.ts in local mode and boots Miniflare v5 against
// `.cloudflare/state/v3` (the same local persistence root used by `cf` and
// `@cloudflare/vite-plugin@2.0.0`).
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";
import { Miniflare } from "miniflare";
import { runnerImport } from "vite-plus";

const root = path.resolve(import.meta.dirname, "..");

function readLocalSecrets() {
  const secrets = {};
  for (const file of [".env", ".dev.vars"]) {
    const full = path.join(root, file);
    if (!existsSync(full)) continue;
    const parsed = parseEnv(readFileSync(full, "utf8"));
    for (const [key, value] of Object.entries(parsed)) {
      if (value !== undefined) secrets[key] = value;
    }
  }
  return secrets;
}

export async function withWorkerModule(file, use) {
  let mf;
  try {
    const { module: cfConfigModule } = await runnerImport(path.join(root, "cloudflare.config.ts"), {
      configFile: false,
      logLevel: "error",
      resolve: { tsconfigPaths: true },
    });
    const resolved =
      typeof cfConfigModule.default === "function"
        ? await cfConfigModule.default({ mode: "local", isPreview: false })
        : await cfConfigModule.default;
    const workerConfig =
      typeof resolved.worker === "function"
        ? await resolved.worker({ mode: "local", isPreview: false })
        : await resolved.worker;

    const envBindings = {};
    for (const [key, binding] of Object.entries(workerConfig.env ?? {})) {
      if (binding) envBindings[key] = binding;
    }
    for (const [key, value] of Object.entries(readLocalSecrets())) {
      envBindings[key] = { type: "text", value };
    }

    mf = new Miniflare({
      cf: false,
      telemetry: { enabled: false },
      enableDevRegistry: false,
      resourcePersistencePath: path.join(root, ".cloudflare/state/v3"),
      workers: [
        {
          config: {
            name: workerConfig.name,
            compatibilityDate: workerConfig.compatibilityDate,
            compatibilityFlags: workerConfig.compatibilityFlags,
            env: envBindings,
            manifest: {
              mainModule: "proxy.mjs",
              modules: {
                "proxy.mjs": { type: "esm", contents: "export default {};" },
              },
            },
          },
        },
      ],
    });

    const env = await mf.getBindings(workerConfig.name);
    const { module } = await runnerImport(file, {
      configFile: false,
      logLevel: "error",
      resolve: { tsconfigPaths: true },
    });
    return await use(module, env);
  } finally {
    await mf?.dispose();
  }
}
