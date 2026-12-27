// The server action, with self-made keys served where Google's would be.
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { inspect } from "node:util";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

import { firebaseSignInAction } from "@/auth/actions";
import { getCurrentUser } from "@/auth/session";
import { getPrisma } from "@/lib/prisma";

import { fakeRequest, randomPhone } from "./auth-helpers";
import { claims, makeKey, PROJECT, sign, type Key } from "./firebase-helpers";
import { resetSharedClient } from "./test-database";

// One request each, also for calls that run at the same time.
const requests = new AsyncLocalStorage<ReturnType<typeof fakeRequest>>();
let request = fakeRequest();
const current = () => requests.getStore() ?? request;
vi.mock("next/headers", () => ({
  cookies: async () => current().cookies,
  headers: async () => current().headers,
}));

let key: Key;
let logs: MockInstance[];
let secrets: string[] = [];
const google = vi.fn<typeof fetch>(async () => Response.json({ keys: [key.jwk] }));

beforeAll(async () => {
  key = await makeKey("kid-1");
});

beforeEach(() => {
  request = fakeRequest();
  secrets = ["uid-SECRET-SUBJECT"];
  vi.stubEnv("SIGN_IN_MODE", "firebase");
  vi.stubEnv("FIREBASE_PROJECT_ID", PROJECT);
  // These are about sign-in by phone, which is off without this.
  vi.stubEnv("SMS_SIGN_IN", "on");
  vi.stubGlobal("fetch", google);
  logs = (["log", "info", "warn", "error", "debug"] as const).map((level) =>
    vi.spyOn(console, level).mockImplementation(() => {}),
  );
});

afterEach(() => {
  const text = printed();
  for (const secret of secrets) expect(text).not.toContain(secret);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

afterAll(resetSharedClient);

const printed = () =>
  logs
    .flatMap((spy) => spy.mock.calls)
    .flat()
    .map((value) => inspect(value, { depth: 10 }))
    .join("\n");

const seconds = () => Math.floor(Date.now() / 1000);

async function tokenFor(phone: string, changes: Record<string, unknown> = {}) {
  const token = await sign(key, claims(phone, seconds(), changes));
  secrets.push(phone.slice(1), ...token.split("."));
  return token;
}

const redirectTo = (path: string) => ({
  digest: expect.stringContaining(`NEXT_REDIRECT;replace;${path};`),
});
const users = (phone: string) => getPrisma().user.findMany({ where: { phone } });
const sessions = (phone: string) => getPrisma().session.findMany({ where: { user: { phone } } });

async function expectNothing(phone: string) {
  expect(await users(phone)).toEqual([]);
  expect(current().jar.size).toBe(0);
}

describe("firebaseSignInAction", () => {
  it("creates an account without a name, starts a session and redirects", async () => {
    const phone = randomPhone();

    await expect(firebaseSignInAction(await tokenFor(phone), "/inbox?a=1")).rejects.toMatchObject(
      redirectTo("/inbox?a=1"),
    );

    const [user] = await users(phone);
    expect(user.name).toBeNull();
    const cookie = request.jar.get("session")!;
    expect(cookie.options).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/" });
    expect(await sessions(phone)).toMatchObject([
      { tokenHash: createHash("sha256").update(cookie.value).digest("hex") },
    ]);
    expect(await getCurrentUser()).toEqual({ id: user.id, phone, email: null, name: null });
  });

  it("signs in the existing account of the number and leaves it as it was", async () => {
    const phone = randomPhone();
    const before = await getPrisma().user.create({ data: { phone, name: "Sara" } });

    await expect(firebaseSignInAction(await tokenFor(phone), "/")).rejects.toMatchObject(
      redirectTo("/"),
    );

    expect(await users(phone)).toEqual([before]);
    expect(await sessions(phone)).toMatchObject([{ userId: before.id }]);
  });

  it("replaces the session the browser already had", async () => {
    const first = randomPhone();
    const second = randomPhone();
    await expect(firebaseSignInAction(await tokenFor(first), "/")).rejects.toThrow("NEXT_REDIRECT");

    await expect(firebaseSignInAction(await tokenFor(second), "/")).rejects.toThrow("NEXT_REDIRECT");

    expect(await sessions(first)).toEqual([]);
    expect(await sessions(second)).toHaveLength(1);
  });

  it("creates one account for calls at the same time", async () => {
    for (let round = 0; round < 3; round += 1) {
      const phone = randomPhone();
      const token = await tokenFor(phone);
      const browsers = Array.from({ length: 8 }, fakeRequest);

      const results = await Promise.allSettled(
        browsers.map((browser) => requests.run(browser, () => firebaseSignInAction(token, "/"))),
      );

      for (const result of results) {
        expect(result).toMatchObject({ status: "rejected", reason: redirectTo("/") });
      }
      const found = await users(phone);
      expect(found).toHaveLength(1);
      const made = await sessions(phone);
      expect(made).toHaveLength(8);
      expect(new Set(browsers.map((b) => b.jar.get("session")!.value)).size).toBe(8);
    }
  });

  it.each<[unknown, string]>([
    ["https://evil.example/x", "/"],
    ["//evil.example", "/"],
    ["/\\evil.example", "/"],
    ["/\t/evil.example", "/"],
    ["/.//evil.example", "/"],
    ["javascript:alert(1)", "/"],
    ["/sign-in", "/"],
    [undefined, "/"],
    [null, "/"],
    [{ path: "/inbox" }, "/"],
    ["/household#top", "/household#top"],
  ])("redirects next %j to %s", async (next, path) => {
    const phone = randomPhone();
    await expect(firebaseSignInAction(await tokenFor(phone), next)).rejects.toMatchObject(
      redirectTo(path),
    );
  });

  it("removes expired sessions", async () => {
    const old = await getPrisma().user.create({ data: { phone: randomPhone() } });
    await getPrisma().session.create({
      data: { tokenHash: `old-${old.id}`, userId: old.id, expiresAt: new Date(Date.now() - 1000) },
    });

    await expect(firebaseSignInAction(await tokenFor(randomPhone()), "/")).rejects.toThrow(
      "NEXT_REDIRECT",
    );

    expect(await getPrisma().session.count({ where: { userId: old.id } })).toBe(0);
  });
});

describe("firebaseSignInAction refusals", () => {
  it.each<[string, Record<string, unknown>, string]>([
    ["an old sign-in", { auth_time: 1 }, "invalidToken"],
    ["another project", { aud: "other-project" }, "invalidToken"],
    ["a password sign-in", { firebase: { sign_in_provider: "password" } }, "invalidToken"],
    ["a US number", { phone_number: "+14155552671" }, "numberNotAllowed"],
    ["a landline", { phone_number: "+966112345678" }, "numberNotAllowed"],
  ])("returns an error for %s and signs nobody in", async (_name, changes, error) => {
    const phone = randomPhone();
    const token = await tokenFor(phone, changes);
    if (typeof changes.phone_number === "string") secrets.push(changes.phone_number.slice(1));

    expect(await firebaseSignInAction(token, "/")).toEqual({ error });
    await expectNothing((changes.phone_number as string) ?? phone);
  });

  it("returns invalidToken for junk", async () => {
    for (const junk of [undefined, {}, 5, "junk", "a".repeat(5000)]) {
      expect(await firebaseSignInAction(junk, "/")).toEqual({ error: "invalidToken" });
    }
    expect(request.jar.size).toBe(0);
  });

  it.each([undefined, "", "code", "firebse", "Firebase"])(
    "is off with SIGN_IN_MODE %j, even for a good token",
    async (mode) => {
      vi.stubEnv("SIGN_IN_MODE", mode);
      const phone = randomPhone();
      google.mockClear();

      expect(await firebaseSignInAction(await tokenFor(phone), "/")).toEqual({
        error: "unavailable",
      });
      await expectNothing(phone);
      expect(google).not.toHaveBeenCalled();
    },
  );

  it.each([undefined, "", "Not A Project"])("fails closed with project ID %j", async (id) => {
    vi.stubEnv("FIREBASE_PROJECT_ID", id);
    const phone = randomPhone();

    expect(await firebaseSignInAction(await tokenFor(phone), "/")).toEqual({
      error: "unavailable",
    });
    await expectNothing(phone);
  });

  it("is unavailable if the database cannot be reached", async () => {
    const phone = randomPhone();
    const token = await tokenFor(phone);
    await resetSharedClient();
    vi.stubEnv("DATABASE_URL", "postgresql://nobody:nothing@127.0.0.1:1/none");
    try {
      expect(await firebaseSignInAction(token, "/")).toEqual({ error: "unavailable" });
      expect(request.jar.size).toBe(0);
    } finally {
      await resetSharedClient();
      vi.unstubAllEnvs();
    }
    expect(await users(phone)).toEqual([]);
  });

  it("logs only the name of a database error", async () => {
    const phone = randomPhone();
    const token = await tokenFor(phone);
    const failure = new Error(`Unique constraint on phone ${phone}, token ${token}`);
    failure.name = "PrismaClientKnownRequestError";
    const transaction = vi.spyOn(getPrisma(), "$transaction").mockRejectedValue(failure);

    expect(await firebaseSignInAction(token, "/")).toEqual({ error: "unavailable" });

    transaction.mockRestore();
    expect(printed()).toContain("PrismaClientKnownRequestError");
    await expectNothing(phone);
  });

  it("is unavailable if the session cannot be started, without details in the log", async () => {
    const phone = randomPhone();
    const token = await tokenFor(phone);
    request.cookies.set = () => {
      throw new Error(`cookie failed for ${phone} ${token}`);
    };

    expect(await firebaseSignInAction(token, "/")).toEqual({ error: "unavailable" });
    expect(request.jar.size).toBe(0);
  });
});
