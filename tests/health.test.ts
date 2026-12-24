import { createServer, type AddressInfo, type Socket } from "node:net";
import { format } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

import { requireTestDatabaseUrl, resetSharedClient } from "./test-database";

const PASSWORD = "s3cret-pw-7Q";
let log: MockInstance<typeof console.error>;

beforeEach(() => {
  log = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(async () => {
  await resetSharedClient();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

async function callHealth(databaseUrl: string | undefined) {
  vi.stubEnv("DATABASE_URL", databaseUrl);
  vi.resetModules();
  const { GET } = await import("@/app/api/health/route");
  const started = Date.now();
  const response = await GET();
  return {
    status: response.status,
    cacheControl: response.headers.get("cache-control"),
    body: await response.text(),
    headers: JSON.stringify([...response.headers]),
    elapsed: Date.now() - started,
  };
}

/** Everything console.error would have printed, including error properties. */
function logged() {
  return log.mock.calls.map((args) => format(...args)).join("\n");
}

function expectSafeFailure(result: Awaited<ReturnType<typeof callHealth>>) {
  expect(result.status).toBe(503);
  // An exact body, so no detail can reach the client.
  expect(result.body).toBe('{"status":"error"}');
  expect(result.cacheControl).toBe("no-store");
  expect(result.headers).not.toContain(PASSWORD);
  expect(log).toHaveBeenCalled();
  expect(logged()).toContain("Health check failed");
  expect(logged()).not.toContain(PASSWORD);
}

/** A free local port with nothing listening on it. */
async function closedPort() {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  await new Promise((done) => server.close(done));
  return port;
}

describe("GET /api/health", () => {
  it("returns 200 when the database answers", async () => {
    const result = await callHealth(requireTestDatabaseUrl());

    expect(result.status).toBe(200);
    expect(result.body).toBe('{"status":"ok"}');
    expect(result.cacheControl).toBe("no-store");
    expect(log).not.toHaveBeenCalled();
  });

  it("is marked as never cached", async () => {
    const route = await import("@/app/api/health/route");

    expect(route.dynamic).toBe("force-dynamic");
  });

  it("returns 503 when DATABASE_URL is missing", async () => {
    const result = await callHealth(undefined);

    expectSafeFailure(result);
    expect(logged()).toContain("DATABASE_URL is not set");
  });

  it("returns 503 when the connection is refused", async () => {
    const port = await closedPort();

    const result = await callHealth(
      `postgresql://grocery:${PASSWORD}@127.0.0.1:${port}/grocery`,
    );

    expectSafeFailure(result);
    expect(logged()).toContain("Can't reach database server");
  });

  it("returns 503 when the database does not exist", async () => {
    const url = new URL(requireTestDatabaseUrl());
    url.password = PASSWORD;
    url.pathname = "/no_such_database";

    const result = await callHealth(url.toString());

    expectSafeFailure(result);
    expect(result.body).not.toContain("no_such_database");
  });

  it.each([
    ["an invalid port", `postgresql://grocery:${PASSWORD}@127.0.0.1:notaport/grocery`],
    ["an unencoded # in the password", `postgresql://grocery:${PASSWORD}#x@127.0.0.1:5432/grocery`],
  ])("does not log the password when the URL has %s", async (_name, url) => {
    const result = await callHealth(url);

    expectSafeFailure(result);
  });

  it("returns 503 within a few seconds when the server never answers", async () => {
    const sockets: Socket[] = [];
    const server = createServer((socket) => sockets.push(socket));
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address() as AddressInfo;

    try {
      const result = await callHealth(
        `postgresql://grocery:${PASSWORD}@127.0.0.1:${port}/grocery`,
      );

      expect(sockets.length).toBeGreaterThan(0);
      expectSafeFailure(result);
      expect(result.elapsed).toBeLessThan(4_500);
    } finally {
      sockets.forEach((socket) => socket.destroy());
      await new Promise((done) => server.close(done));
    }
  }, 15_000);
});
