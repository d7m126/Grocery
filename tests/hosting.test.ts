// What a hosting service relies on: response headers, what it is asked to run,
// and the message of a release without a database address.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

import nextConfig from "../next.config";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

afterEach(() => vi.unstubAllEnvs());

async function headersFor(nodeEnv: string) {
  vi.stubEnv("NODE_ENV", nodeEnv);
  const rules = await nextConfig.headers!();
  expect(rules.map((rule) => rule.source)).toEqual(["/:path*"]);
  return Object.fromEntries(rules[0].headers.map(({ key, value }) => [key, value]));
}

describe("response headers", () => {
  const always = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Content-Security-Policy": "frame-ancestors 'none'",
    "Referrer-Policy": "strict-origin-when-cross-origin",
  };

  it("adds HSTS in production, without subdomains or preload", async () => {
    expect(await headersFor("production")).toEqual({
      ...always,
      "Strict-Transport-Security": "max-age=31536000",
    });
  });

  it.each(["development", "test"])("has no HSTS with NODE_ENV=%s", async (nodeEnv) => {
    expect(await headersFor(nodeEnv)).toEqual(always);
  });

  it("does not say which framework serves them", () => {
    expect(nextConfig.poweredByHeader).toBe(false);
  });
});

describe("hosting files", () => {
  it("has the release update the database and checks the health route", () => {
    const tarout = JSON.parse(read(".tarout/config.json"));
    const { scripts } = JSON.parse(read("package.json"));

    expect(tarout.releaseCommand).toBe("npm run db:deploy");
    expect(scripts["db:deploy"]).toBe("prisma migrate deploy");
    expect(tarout.healthCheck).toEqual({ path: "/api/health", expectedStatus: 200 });
    expect(tarout.smokePaths).toEqual(["/api/health"]);
  });

  it("installs the build tools also where NODE_ENV is production", () => {
    expect(read(".npmrc")).toMatch(/^include=dev$/m);
  });
});

describe("prisma without DATABASE_URL", () => {
  // Empty, and so .env does not fill it in.
  const prisma = (...args: string[]) =>
    spawnSync(process.execPath, ["node_modules/prisma/build/index.js", ...args], {
      cwd: root,
      env: { ...process.env, DATABASE_URL: "" },
      encoding: "utf8",
      timeout: 60_000,
    });

  it("fails a migration and names the setting", () => {
    const result = prisma("migrate", "deploy");

    expect(result.status).not.toBe(0);
    expect(result.status).not.toBeNull();
    expect(result.stderr).toContain("DATABASE_URL is not set, so the database cannot be prepared");
  }, 70_000);

  it("says nothing about it for commands that need no database", () => {
    const result = prisma("validate");

    expect(result.status).toBe(0);
    expect(result.stdout + result.stderr).not.toContain("DATABASE_URL is not set");
  }, 70_000);
});
