import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig, lazyPlugins } from "vite-plus";
import cloudflareResources from "./cloudflare.resources.json" with { type: "json" };

export default defineConfig({
  staged: {
    "*": "vp check --fix",
  },
  fmt: {
    ignorePatterns: [
      ".agents/**",
      ".claude/**",
      ".cloudflare/**",
      "db/migrations/**",
      "**/routeTree.gen.ts",
    ],
  },
  lint: {
    plugins: ["typescript", "react", "unicorn", "oxc", "import", "jsx-a11y"],
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    // A correctness finding fails the check; a warning would not.
    categories: {
      correctness: "error",
    },
    ignorePatterns: [
      ".agents/**",
      ".claude/**",
      ".cloudflare/**",
      "db/migrations/meta/**",
      "**/routeTree.gen.ts",
    ],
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
  run: {
    tasks: {
      "check:tokens": {
        command: "node scripts/check-tokens.mjs",
      },
      "cf:types": {
        command: "pnpm cf workers types",
        cache: {
          env: [
            "CLOUDFLARE_PREVIEW_BUILD",
            "CLOUDFLARE_PREVIEW_D1_ID",
            "CLOUDFLARE_PREVIEW_R2_BUCKET",
            "CLOUDFLARE_PREVIEW_APP_URL",
            "CLOUDFLARE_PREVIEW_TURNSTILE_SITE_KEY",
            "CLOUDFLARE_STAGING_D1_ID",
            "CLOUDFLARE_STAGING_R2_BUCKET",
          ],
          untrackedEnv: ["CF_SEND_TELEMETRY"],
        },
      },
      build: {
        command: "vp build",
        cache: {
          env: [
            "CLOUDFLARE_PREVIEW_BUILD",
            "CLOUDFLARE_PREVIEW_D1_ID",
            "CLOUDFLARE_PREVIEW_R2_BUCKET",
            "CLOUDFLARE_PREVIEW_APP_URL",
            "CLOUDFLARE_PREVIEW_TURNSTILE_SITE_KEY",
            "CLOUDFLARE_STAGING_D1_ID",
            "CLOUDFLARE_STAGING_R2_BUCKET",
          ],
        },
      },
      "build:local": {
        command: "vp build --mode local",
      },
      "build:preview": {
        command: "CLOUDFLARE_PREVIEW_BUILD=true vp build --mode preview",
        cache: {
          env: [
            "CLOUDFLARE_PREVIEW_D1_ID",
            "CLOUDFLARE_PREVIEW_R2_BUCKET",
            "CLOUDFLARE_PREVIEW_APP_URL",
            "CLOUDFLARE_PREVIEW_TURNSTILE_SITE_KEY",
          ],
        },
      },
      "build:staging": {
        command: "vp build --mode staging",
        cache: {
          env: ["CLOUDFLARE_STAGING_D1_ID", "CLOUDFLARE_STAGING_R2_BUCKET"],
        },
      },
      deploy: {
        command: "pnpm cf deploy --prebuilt",
        cache: false,
      },
      "deploy:staging": {
        command: "pnpm cf deploy --prebuilt --mode staging",
        cache: false,
      },
      "deploy:preview": {
        command: "pnpm cf previews deploy --prebuilt",
        cache: false,
      },
      "db:migrate:local": {
        command: `pnpm cf d1 migrations apply ${cloudflareResources.localD1Id} --local --dir ./db/migrations`,
        cache: false,
      },
    },
  },
  server: {
    port: 3000,
  },
  preview: {
    port: 3000,
  },
  resolve: {
    tsconfigPaths: true,
  },
  environments: { ssr: { build: { sourcemap: true } } },
  // Lazy, so `vp check`, `vp lint`, and `vp fmt` read this file without
  // starting the plugins. `cloudflare()` must come before the framework plugin.
  plugins: lazyPlugins(() => [
    cloudflare({ viteEnvironment: { name: "ssr" } }),
    tailwindcss(),
    tanstackStart(),
    viteReact(),
  ]),
});
