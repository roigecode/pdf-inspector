import { defineConfig, devices } from "@playwright/test";

// Load AUTH_USERNAME/AUTH_PASSWORD (and friends) the same way Next does. The
// file is optional — dev defaults (admin / pdf-inspector) apply without it.
try {
  process.loadEnvFile(".env.local");
} catch {
  /* no .env.local — fall through to dev defaults */
}

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  // Raster jobs are memory-heavy — never run two browser jobs concurrently.
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  timeout: 120_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL: "http://127.0.0.1:3100",
    acceptDownloads: true,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "setup", testMatch: "auth.setup.ts" },
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], storageState: ".auth/user.json" },
      dependencies: ["setup"],
    },
  ],
  webServer: {
    command: "npm run start -- -p 3100",
    url: "http://127.0.0.1:3100/login",
    reuseExistingServer: true,
    timeout: 180_000,
  },
});
