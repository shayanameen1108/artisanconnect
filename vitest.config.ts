import path from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { configDefaults, defineConfig } from "vite-plus";

// A file of its own, not a `test` block in vite.config.ts: the tests load the
// domain through cloudflareTest directly against cloudflare.config.ts without
// starting TanStack Start's app plugins.
export default defineConfig(async () => {
  const migrations = await readD1Migrations(path.join(import.meta.dirname, "db/migrations"));
  return {
    resolve: { tsconfigPaths: true },
    assetsInclude: ["tests/fixtures/**/*.heic"],
    plugins: [
      cloudflareTest({
        config: true,
        main: "./tests/support/worker.ts",
        // Workers AI has no local simulation; tests inject a fake ContentReader.
        remoteBindings: false,
        miniflare: { bindings: { TEST_MIGRATIONS: migrations } },
      }),
    ],
    test: {
      exclude: [...configDefaults.exclude, "tests/e2e/**"],
      include: ["tests/**/*.test.ts"],
      // A test drives whole Engagements through workerd, and the slowest take
      // about five seconds alone: past Vitest's default when the machine is busy.
      testTimeout: 20_000,
    },
  };
});
