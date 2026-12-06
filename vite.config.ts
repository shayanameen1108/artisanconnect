import path from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { configDefaults, defineConfig, lazyPlugins } from "vite-plus";
import { voidPlugin } from "void";

export default defineConfig({
  staged: {
    "*": "vp check --fix",
  },
  fmt: {
    ignorePatterns: [
      ".agents/**",
      ".claude/**",
      "**/routeTree.gen.ts",
      "db/migrations/meta/**",
      "void.lock.json",
    ],
  },
  lint: {
    plugins: ["typescript", "react", "unicorn", "oxc", "import", "jsx-a11y"],
    // A correctness finding fails the check; a warning would not.
    categories: {
      correctness: "error",
    },
    ignorePatterns: [".agents/**", ".claude/**", "**/routeTree.gen.ts", "db/migrations/meta/**"],
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    options: {
      typeAware: true,
      typeCheck: true,
    },
    rules: {
      "vite-plus/prefer-vite-plus-imports": "error",
      // A promise nobody awaits loses its failure; the domain is async throughout.
      "typescript/no-floating-promises": "error",
      // A voice note a party records has no captions; the Admin reads its transcript.
      "jsx-a11y/media-has-caption": "off",
      // role="status" on a line of text, and role="img" on a row of stars, are the
      // patterns WAI-ARIA gives; <output> and <img> do not mean them.
      "jsx-a11y/prefer-tag-over-role": "off",
    },
    overrides: [
      {
        files: ["**/*.test.ts", "**/*.test.tsx"],
        plugins: ["vitest"],
        rules: {
          "vitest/expect-expect": ["warn", { assertFunctionNames: ["expect", "expect*"] }],
        },
      },
      {
        // A test stubs a fake's method by keeping the original to put back.
        files: ["tests/**"],
        rules: {
          "typescript/unbound-method": "off",
        },
      },
      {
        // shadcn's own components and hooks, as it writes them, never forked: an
        // input group's click only focuses its input, which the keyboard reaches
        // by itself; a chart's colour key and the phone check are its own code.
        files: ["src/components/ui/**", "src/hooks/**"],
        rules: {
          "jsx-a11y/label-has-associated-control": "off",
          "jsx-a11y/click-events-have-key-events": "off",
          "jsx-a11y/no-noninteractive-element-interactions": "off",
          "typescript/restrict-template-expressions": "off",
          "react/set-state-in-effect": "off",
        },
      },
      {
        // Every rule lives in the domain module (ADR 0017): pages and components
        // may import only its types and the modules shared with the web app.
        files: ["src/routes/**", "src/components/**"],
        rules: {
          "no-restricted-imports": [
            "error",
            {
              patterns: [
                {
                  group: ["@/domain/**", "!@/domain/shared/**", "!@/domain/*/inputs"],
                  allowTypeImports: true,
                  message:
                    "A rule belongs in src/domain; reach it through a server function in src/web.",
                },
              ],
            },
          ],
        },
      },
    ],
  },
  test: process.env.VITEST
    ? {
        projects: [
          {
            resolve: { tsconfigPaths: true },
            assetsInclude: ["tests/fixtures/**/*.heic"],
            plugins: [
              cloudflareTest(async () => ({
                config: false,
                main: "./tests/support/worker.ts",
                // Workers AI has no local simulation; tests inject a fake ContentReader.
                remoteBindings: false,
                miniflare: {
                  compatibilityDate: "2026-09-11",
                  compatibilityFlags: ["nodejs_compat"],
                  d1Databases: ["DB"],
                  r2Buckets: ["R2"],
                  images: { binding: "IMAGES" },
                  bindings: {
                    TEST_MIGRATIONS: await readD1Migrations(
                      path.join(import.meta.dirname, "db/migrations"),
                    ),
                  },
                },
              })),
            ],
            test: {
              include: ["tests/**/*.test.ts"],
              exclude: [...configDefaults.exclude, "tests/e2e/**"],
              // A test drives whole Engagements through workerd, and the slowest take
              // about five seconds alone: past Vitest's default when the machine is busy.
              testTimeout: 20_000,
            },
          },
        ],
      }
    : {
        exclude: [...configDefaults.exclude, "tests/e2e/**"],
      },
  run: {
    tasks: {
      "check:tokens": "node scripts/check-tokens.mjs",
      // A deploy must always run, never be replayed from the task cache.
      deploy: {
        command: "WORKER_TARGET=production void deploy --platform cloudflare",
        cache: false,
      },
      "deploy:staging": {
        command: "WORKER_TARGET=staging void deploy --platform cloudflare",
        cache: false,
      },
      "deploy:production": {
        command: "WORKER_TARGET=production void deploy --platform cloudflare",
        cache: false,
      },
    },
  },
  server: {
    port: 3000,
  },
  resolve: {
    tsconfigPaths: true,
  },
  environments: { ssr: { build: { sourcemap: true } } },
  // Lazy, so `vp check`, `vp lint`, and `vp fmt` read this file without
  // starting the plugins. voidPlugin must come before the framework plugin
  // and is disabled under Vitest (which uses cloudflareTest directly).
  plugins: lazyPlugins(() => [
    ...(process.env.VITEST ? [] : [voidPlugin()]),
    tailwindcss(),
    tanstackStart(),
    viteReact(),
  ]),
});
