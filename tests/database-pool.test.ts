// DATABASE_POOL_MAX: how many database connections one copy of the app opens.
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

import { databasePoolMax } from "@/auth/config";

import { requireTestDatabaseUrl, resetSharedClient } from "./test-database";

let warn: MockInstance;

beforeEach(() => {
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(async () => {
  await resetSharedClient();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("databasePoolMax", () => {
  it.each([
    [undefined, 10],
    ["", 10],
    ["  ", 10],
    ["1", 1],
    [" 25 ", 25],
  ])("reads %j as %i without a warning", (value, max) => {
    vi.stubEnv("DATABASE_POOL_MAX", value);
    expect(databasePoolMax()).toBe(max);
    expect(warn).not.toHaveBeenCalled();
  });

  it.each(["0", "00", " 0 "])("reads %j as 10, and says that 1 is the least", (value) => {
    vi.stubEnv("DATABASE_POOL_MAX", value);
    expect(databasePoolMax()).toBe(10);
    expect(warn.mock.calls).toEqual([["DATABASE_POOL_MAX must be 1 or more; using 10."]]);
  });

  it.each(["ten", "-3", "2.5", "1e3", "5 connections"])("reads %j as 10, and says so", (value) => {
    vi.stubEnv("DATABASE_POOL_MAX", value);
    expect(databasePoolMax()).toBe(10);
    expect(warn).toHaveBeenCalledWith("DATABASE_POOL_MAX is not a whole number; using 10.");
  });
});

describe("the shared client", () => {
  /** How many connections serve 15 queries that are all under way at once. */
  async function connectionsUsed(setting: string | undefined) {
    vi.stubEnv("DATABASE_URL", requireTestDatabaseUrl());
    vi.stubEnv("DATABASE_POOL_MAX", setting);
    vi.resetModules();
    const { getPrisma } = await import("@/lib/prisma");
    const results = await Promise.all(
      Array.from({ length: 15 }, () =>
        getPrisma().$queryRaw<{ pid: number }[]>`
          SELECT pg_backend_pid() AS pid, pg_sleep(0.2)::text AS slept`,
      ),
    );
    return new Set(results.map((rows) => rows[0].pid)).size;
  }

  it.each([
    [undefined, 10],
    ["2", 2],
    ["12", 12],
    ["0", 10],
    ["junk", 10],
  ])("with DATABASE_POOL_MAX %j opens at most %i connections", async (setting, max) => {
    expect(await connectionsUsed(setting)).toBe(max);
  });
});
