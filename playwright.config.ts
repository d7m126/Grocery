import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

import * as firebase from "./e2e/firebase/settings";
import * as open from "./e2e/open/settings";
import { openDatabaseUrl } from "./tests/open-database";

if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (!testDatabaseUrl) {
  throw new Error("TEST_DATABASE_URL is not set. See README.md.");
}

const port = 3100; // Not 3000, so a running dev server is left alone.
const baseURL = `http://localhost:${port}`;

// What every server is given.
const env = {
  DATABASE_URL: testDatabaseUrl,
  AUTH_SECRET: "test-only-secret-not-for-real-use-0123456789",
  SMS_PROVIDER: "console",
  // Every test signs in from the same address.
  SMS_LIMIT_PER_IP_PER_HOUR: "10000",
  SMS_LIMIT_GLOBAL_PER_HOUR: "10000",
};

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
  // One after the other: the second one serves the build that the first one makes.
  webServer: [
    {
      command: "npm run db:deploy && npm run build && npm start",
      url: baseURL,
      timeout: 180_000,
      reuseExistingServer: false,
      env: {
        ...env,
        PORT: String(port),
        SIGN_IN_MODE: "code",
      },
    },
    {
      // Sign-in with Firebase, with Google's keys stubbed (e2e/firebase/).
      command: `node node_modules/next/dist/bin/next start -p ${firebase.port}`,
      url: firebase.firebaseURL,
      timeout: 60_000,
      reuseExistingServer: false,
      env: {
        ...env,
        SIGN_IN_MODE: "firebase",
        FIREBASE_PROJECT_ID: firebase.projectId,
        FIREBASE_API_KEY: "stub-api-key",
        NEXT_TELEMETRY_DISABLED: "1",
        NODE_OPTIONS: firebase.stubOptions(),
      },
    },
    {
      // SIGN_IN_MODE=open, with a database of its own: its hourly limit for new
      // accounts counts every user, and the other tests make many.
      command: `node node_modules/prisma/build/index.js migrate deploy && node node_modules/next/dist/bin/next start -p ${open.port}`,
      url: open.openURL,
      timeout: 60_000,
      reuseExistingServer: false,
      env: {
        ...env,
        DATABASE_URL: openDatabaseUrl("open_e2e"),
        SIGN_IN_MODE: "open",
        NEXT_TELEMETRY_DISABLED: "1",
      },
    },
  ],
});
