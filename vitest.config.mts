import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.{ts,tsx}", "tests/**/*.test.{ts,tsx}"],
    passWithNoTests: true,
    globalSetup: "./vitest.global-setup.ts",
    // Tests must never touch the development database.
    env: {
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "",
      AUTH_SECRET: "test-only-secret-not-for-real-use-0123456789",
      SMS_PROVIDER: "console",
      SIGN_IN_MODE: "code",
      // Set, so that a developer's .env cannot change what the tests see.
      SMS_SIGN_IN: "",
      DATABASE_TLS_NAME: "",
    },
  },
});
