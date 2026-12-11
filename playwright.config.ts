import { randomBytes } from "node:crypto";
import { defineConfig, devices } from "@playwright/test";

// Load AUTH_* the same way Next does. Without .env.local, generate throwaway
// credentials for this run (the app has no built-in defaults).
try {
  process.loadEnvFile(".env.local");
} catch {
  /* no .env.local */
}
process.env.AUTH_USERNAME ||= "e2e";
process.env.AUTH_PASSWORD ||= randomBytes(16).toString("hex");
process.env.AUTH_SECRET ||= randomBytes(32).toString("hex");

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
    env: {
      AUTH_USERNAME: process.env.AUTH_USERNAME,
      AUTH_PASSWORD: process.env.AUTH_PASSWORD,
      AUTH_SECRET: process.env.AUTH_SECRET,
    },
    reuseExistingServer: true,
    timeout: 180_000,
  },
});
