import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (!testDatabaseUrl) {
  throw new Error("TEST_DATABASE_URL is not set. See README.md.");
}

const port = 3100; // Not 3000, so a running dev server is left alone.
const baseURL = `http://localhost:${port}`;

export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/global-setup.ts",
  forbidOnly: Boolean(process.env.CI),
  reporter: "list",
  use: {
    baseURL,
    trace: "retain-on-failure",
  },
  projects: [{ name: "mobile-chromium", use: { ...devices["Pixel 7"] } }],
  webServer: {
    command: "npm run db:deploy && npm run build && npm start",
    url: baseURL,
    timeout: 180_000,
    reuseExistingServer: false,
    env: {
      DATABASE_URL: testDatabaseUrl,
      PORT: String(port),
      AUTH_SECRET: "test-only-secret-not-for-real-use-0123456789",
      SMS_PROVIDER: "console",
      SIGN_IN_MODE: "code",
      // Every test signs in from the same address.
      SMS_LIMIT_PER_IP_PER_HOUR: "10000",
      SMS_LIMIT_GLOBAL_PER_HOUR: "10000",
    },
  },
});
