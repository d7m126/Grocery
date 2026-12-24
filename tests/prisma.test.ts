import { afterEach, describe, expect, it, vi } from "vitest";

import { requireTestDatabaseUrl, resetSharedClient } from "./test-database";

async function load() {
  vi.resetModules(); // A fresh module, as after a hot reload.
  return import("@/lib/prisma");
}

afterEach(async () => {
  await resetSharedClient();
  vi.unstubAllEnvs();
});

describe("shared Prisma client", () => {
  it("can be imported without DATABASE_URL", async () => {
    vi.stubEnv("DATABASE_URL", undefined);

    await expect(load()).resolves.toHaveProperty("getPrisma");
    expect(globalThis).not.toHaveProperty("prisma");
  });

  it("reads only DATABASE_URL", async () => {
    vi.stubEnv("DATABASE_URL", undefined);
    vi.stubEnv("TEST_DATABASE_URL", "postgresql://a:b@127.0.0.1:1/other");
    const { getPrisma } = await load();

    expect(() => getPrisma()).toThrow("DATABASE_URL is not set");
  });

  it("connects to the test database", async () => {
    const url = requireTestDatabaseUrl();
    vi.stubEnv("DATABASE_URL", url);
    const { getPrisma } = await load();

    const rows = await getPrisma().$queryRaw<{ name: string }[]>`
      SELECT current_database()::text AS name`;

    expect(rows[0].name).toBe(new URL(url).pathname.slice(1));
  });

  it("reuses one client across calls and hot reloads", async () => {
    vi.stubEnv("DATABASE_URL", "postgresql://a:b@127.0.0.1:1/unused");
    const first = await load();
    const client = first.getPrisma();

    expect(first.getPrisma()).toBe(client);
    const second = await load();
    expect(second.getPrisma).not.toBe(first.getPrisma);
    expect(second.getPrisma()).toBe(client);
  });
});
