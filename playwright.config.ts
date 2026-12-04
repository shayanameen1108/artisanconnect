import { defineConfig } from "@playwright/test";

// Google Chrome has no Linux arm64 build, so fall back to Playwright's Chromium there.
const channel = process.platform === "linux" && process.arch === "arm64" ? undefined : "chrome";

// One worker: each seed writes the local D1 file the preview server also holds,
// and two writers at once lock it.
export default defineConfig({
  testDir: "tests/e2e",
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  // A journey signs in several people and walks through multiple screens.
  timeout: 60_000,
  // A line per test, on CI too, where the default prints only dots.
  reporter: "list",
  use: {
    baseURL: "http://localhost:3000",
    channel,
    trace: "on-first-retry",
  },
  webServer: {
    command: "vp preview --host localhost --port 3000 --strictPort",
    url: "http://localhost:3000",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: { VOID_INSPECTOR_PORT: "false" },
  },
});
