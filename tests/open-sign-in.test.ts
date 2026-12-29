// SIGN_IN_MODE=open: a phone number alone signs in, and only in that mode.
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { inspect } from "node:util";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

import { firebaseSignInAction, openSignInAction, signInAction } from "@/auth/actions";
import { MAX_NEW_OPEN_USERS_PER_HOUR } from "@/auth/codes";
import { signInMode } from "@/auth/config";
import { getCurrentUser } from "@/auth/session";
import type { SignInState } from "@/auth/sign-in-state";
import { getPrisma } from "@/lib/prisma";

import { fakeRequest, randomPhone } from "./auth-helpers";
import { claims, makeKey, PROJECT, sign } from "./firebase-helpers";
import { empty, migrate, openDatabaseUrl, run } from "./open-database";
import { resetSharedClient } from "./test-database";

const requests = new AsyncLocalStorage<ReturnType<typeof fakeRequest>>();
let request = fakeRequest();
const current = () => requests.getStore() ?? request;
vi.mock("next/headers", () => ({
  cookies: async () => current().cookies,
  headers: async () => current().headers,
}));

const url = openDatabaseUrl("open_unit");
let logs: MockInstance[];
/** Parts of phone numbers that must never be printed. */
let secrets: string[] = [];

beforeAll(async () => {
  migrate(url);
  await resetSharedClient();
}, 60_000);

beforeEach(async () => {
  await empty(url);
  request = fakeRequest();
  secrets = [];
  vi.stubEnv("DATABASE_URL", url);
  vi.stubEnv("SIGN_IN_MODE", "open");
  logs = (["log", "info", "warn", "error", "debug", "trace"] as const).map((level) =>
    vi.spyOn(console, level).mockImplementation(() => {}),
  );
});

afterEach(() => {
  const text = printed();
  for (const secret of secrets) expect(text, "a phone number was logged").not.toContain(secret);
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

const newPhone = () => {
  const phone = randomPhone();
  secrets.push(phone.slice(4));
  return phone;
};
const local = (phone: string) => `0${phone.slice(4)}`;
const previous: SignInState = { id: 0, step: "phone", country: "SA", phone: "", waitSeconds: 0 };

function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}
const open = (phone: string, fields: Record<string, string> = {}) =>
  openSignInAction(previous, form({ country: "SA", phone, next: "/", ...fields }));

const redirectTo = (path: string) => ({
  digest: expect.stringContaining(`NEXT_REDIRECT;replace;${path};`),
});
const signsIn = (phone: string) => expect(open(phone)).rejects.toMatchObject(redirectTo("/"));

const userCount = () => getPrisma().user.count();
const sessionCount = () => getPrisma().session.count();
const users = (phone: string) => getPrisma().user.findMany({ where: { phone } });
const addUsers = (count: number, createdAt = new Date()) =>
  getPrisma().user.createMany({
    data: Array.from({ length: count }, () => ({ phone: newPhone(), createdAt })),
  });

async function expectNothing() {
  expect(await userCount()).toBe(0);
  expect(await sessionCount()).toBe(0);
  expect(current().jar.size).toBe(0);
}

describe("signInMode", () => {
  it.each([
    [undefined, "code"],
    ["", "code"],
    ["  ", "code"],
    ["code", "code"],
    ["firebase", "firebase"],
    ["open", "open"],
  ])("reads %j as %s", (value, mode) => {
    vi.stubEnv("SIGN_IN_MODE", value);
    expect(signInMode()).toBe(mode);
  });

  it.each(["Open", "OPEN", "opened", "ope", "open,code", '"open"', "true", "1", "Code"])(
    "turns nothing on for %j",
    (value) => {
      vi.stubEnv("SIGN_IN_MODE", value);
      expect(signInMode()).toBeNull();
    },
  );
});

describe("openSignInAction outside open mode", () => {
  const modes = [undefined, "", "code", "firebase", "Open", "OPEN", "opened", "true", "1"];

  it.each(modes)("with SIGN_IN_MODE %j makes no user and no session", async (mode) => {
    vi.stubEnv("SIGN_IN_MODE", mode);
    const transaction = vi.spyOn(getPrisma(), "$transaction");
    const phone = newPhone();

    for (const input of [phone, local(phone)]) {
      expect(await open(input, { intent: "send", mode: "open" })).toMatchObject({
        step: "phone",
        error: "unavailable",
      });
    }

    expect(transaction).not.toHaveBeenCalled();
    transaction.mockRestore();
    await expectNothing();
  });

  it.each(modes)("with SIGN_IN_MODE %j does not sign in to an existing account", async (mode) => {
    vi.stubEnv("SIGN_IN_MODE", mode);
    const phone = newPhone();
    await getPrisma().user.create({ data: { phone, name: "Sara" } });

    expect(await open(local(phone))).toMatchObject({ error: "unavailable" });

    expect(await sessionCount()).toBe(0);
    expect(request.jar.size).toBe(0);
  });

  it("does not trust the previous state", async () => {
    vi.stubEnv("SIGN_IN_MODE", "code");
    const forged = { ...previous, phone: newPhone(), step: "code" as const, sent: true };
    expect(await openSignInAction(forged, form({ phone: local(forged.phone) }))).toMatchObject({
      error: "unavailable",
    });
    await expectNothing();
  });
});

describe("the other ways of signing in, in open mode", () => {
  it.each(["send", "verify", "", "resend"])("refuses the code flow (intent %j)", async (intent) => {
    const phone = newPhone();
    const state = await signInAction(
      previous,
      form({ intent, step: "code", country: "SA", phone: local(phone), code: "123456", next: "/" }),
    );

    expect(state).toMatchObject({ step: "phone", error: "unavailable" });
    expect(await getPrisma().signInCode.count()).toBe(0);
    await expectNothing();
  });

  it("does not accept a code made before the mode was changed", async () => {
    const phone = newPhone();
    vi.stubEnv("SIGN_IN_MODE", "code");
    await signInAction(previous, form({ intent: "send", phone: local(phone) }));
    const line = logs.flatMap((spy) => spy.mock.calls).map(String).join("\n");
    const code = /: (\d{6})/.exec(line)![1];
    for (const spy of logs) spy.mockClear(); // The console SMS provider prints the number.

    vi.stubEnv("SIGN_IN_MODE", "open");
    expect(
      await signInAction(previous, form({ intent: "verify", step: "code", phone, code })),
    ).toMatchObject({ error: "unavailable" });
    await expectNothing();
  });

  it("refuses a good Firebase token", async () => {
    const key = await makeKey("kid-open");
    const google = vi.fn<typeof fetch>(async () => Response.json({ keys: [key.jwk] }));
    vi.stubGlobal("fetch", google);
    vi.stubEnv("FIREBASE_PROJECT_ID", PROJECT);
    const token = await sign(key, claims(newPhone(), Math.floor(Date.now() / 1000)));

    expect(await firebaseSignInAction(token, "/")).toEqual({ error: "unavailable" });

    expect(google).not.toHaveBeenCalled();
    await expectNothing();
  });
});

describe("openSignInAction", () => {
  it("creates an account without a name, starts a session and needs no other settings", async () => {
    for (const name of ["AUTH_SECRET", "SMS_PROVIDER", "FIREBASE_PROJECT_ID", "FIREBASE_API_KEY"]) {
      vi.stubEnv(name, undefined);
    }
    const phone = newPhone();

    await signsIn(local(phone));

    const [user] = await users(phone);
    expect(user.name).toBeNull();
    expect(await getCurrentUser()).toEqual({ id: user.id, phone, name: null });
    expect(request.jar.get("session")!.options).toMatchObject({ httpOnly: true, sameSite: "lax" });
    expect(await getPrisma().signInCode.count()).toBe(0);
  });

  it("maps every written form of a number to one account", async () => {
    const phone = "+966501239876";
    secrets.push("501239876", "٥٠١٢٣٩٨٧٦");
    const arabic = (text: string) => text.replace(/\d/g, (d) => "٠١٢٣٤٥٦٧٨٩"[Number(d)]);
    const persian = (text: string) => text.replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[Number(d)]);
    const forms = [
      "0501239876",
      "501239876",
      "+966501239876",
      "00966501239876",
      "966501239876",
      "+966 50 123 9876",
      "050-123-9876",
      "(050) 123 9876",
      "  0501239876  ",
      "+9660501239876",
      "\u200e+966501239876\u200f",
      "\u202a0501239876\u202c",
      arabic("0501239876"),
      arabic("+966501239876"),
      arabic("00966501239876"),
      persian("0501239876"),
    ];
    const refused: string[] = [];
    for (const input of forms) {
      const result = await open(input).catch((error: { digest?: string }) => error);
      if (!("digest" in result)) refused.push(JSON.stringify(input));
    }

    expect(refused).toEqual([]);
    expect(await users(phone)).toHaveLength(1);
    expect(await userCount()).toBe(1);
  });

  it("uses a +966 number whatever country the form names", async () => {
    const phone = newPhone();
    for (const country of ["US", "nonsense", ""]) {
      await expect(open(phone, { country })).rejects.toMatchObject(redirectTo("/"));
    }
    expect(await userCount()).toBe(1);
  });

  it.each([
    ["", "SA", "invalidPhone"],
    ["hello", "SA", "invalidPhone"],
    ["123", "SA", "invalidPhone"],
    ["0112345678", "SA", "invalidPhone"],
    ["050123456", "SA", "invalidPhone"],
    ["05012345678", "SA", "invalidPhone"],
    ["call 0501234567", "SA", "invalidPhone"],
    ["0501234567 ext 2", "SA", "invalidPhone"],
    ["0".repeat(500), "SA", "invalidPhone"],
    ["+971501234567", "SA", "numberNotAllowed"],
    ["+14155552671", "SA", "numberNotAllowed"],
    ["4155552671", "US", "numberNotAllowed"],
    ["0501234567", "AE", "numberNotAllowed"],
  ])("refuses %j (%s) with %s and keeps the input", async (input, country, error) => {
    if (input.length > 8) secrets.push(input.slice(-9));
    expect(await open(input, { country })).toMatchObject({
      step: "phone",
      error,
      phone: input.slice(0, 40),
      country,
    });
    await expectNothing();
  });

  it("refuses a form without a number, or with a file for one", async () => {
    const data = new FormData();
    data.set("phone", new Blob(["0501234567"]));
    for (const body of [new FormData(), data]) {
      expect(await openSignInAction(previous, body)).toMatchObject({ error: "invalidPhone" });
    }
    await expectNothing();
  });

  it("signs in an existing account and leaves it as it was", async () => {
    const phone = newPhone();
    const before = await getPrisma().user.create({ data: { phone, name: "Sara" } });

    await signsIn(local(phone));

    expect(await users(phone)).toEqual([before]);
    expect(await getPrisma().session.findMany()).toMatchObject([{ userId: before.id }]);
  });

  it("replaces the session the browser already had", async () => {
    await signsIn(newPhone());
    const second = newPhone();
    await signsIn(second);
    expect(await getPrisma().session.findMany({ select: { user: true } })).toMatchObject([
      { user: { phone: second } },
    ]);
  });

  it.each<[string, string]>([
    ["/inbox?a=1", "/inbox?a=1"],
    ["/household#top", "/household#top"],
    ["https://evil.example/x", "/"],
    ["//evil.example", "/"],
    ["/\\evil.example", "/"],
    ["/\t/evil.example", "/"],
    ["/.//evil.example", "/"],
    ["javascript:alert(1)", "/"],
    ["/sign-in", "/"],
    ["", "/"],
  ])("redirects next %j to %s", async (next, path) => {
    await expect(open(newPhone(), { next })).rejects.toMatchObject(redirectTo(path));
  });

  it("makes one account for calls at the same time", async () => {
    const phone = newPhone();
    const browsers = Array.from({ length: 8 }, fakeRequest);
    const results = await Promise.allSettled(
      browsers.map((browser) => requests.run(browser, () => open(local(phone)))),
    );
    for (const result of results) {
      expect(result).toMatchObject({ status: "rejected", reason: redirectTo("/") });
    }
    expect(await userCount()).toBe(1);
    expect(await sessionCount()).toBe(8);
  });

  it("removes expired sessions", async () => {
    const old = await getPrisma().user.create({ data: { phone: newPhone() } });
    await getPrisma().session.create({
      data: { tokenHash: "old", userId: old.id, expiresAt: new Date(Date.now() - 1000) },
    });
    await signsIn(newPhone());
    expect(await getPrisma().session.count({ where: { userId: old.id } })).toBe(0);
  });

  it("logs only the name of a database error", async () => {
    const phone = newPhone();
    const failure = new Error(`Unique constraint on phone ${phone}`);
    failure.name = "PrismaClientKnownRequestError";
    const transaction = vi.spyOn(getPrisma(), "$transaction").mockRejectedValue(failure);

    expect(await open(local(phone))).toMatchObject({ error: "unavailable", phone: local(phone) });

    transaction.mockRestore();
    expect(printed()).toContain("PrismaClientKnownRequestError");
    await expectNothing();
  });

  it("is unavailable if the session cannot be started, without details in the log", async () => {
    const phone = newPhone();
    request.cookies.set = () => {
      throw new Error(`cookie failed for ${phone}`);
    };
    expect(await open(local(phone))).toMatchObject({ error: "unavailable" });
    expect(request.jar.size).toBe(0);
  });
});

describe("the hourly limit for new accounts", () => {
  it("is 50", () => expect(MAX_NEW_OPEN_USERS_PER_HOUR).toBe(50));

  it("lets the 50th new account in and not the 51st", async () => {
    await addUsers(49);
    await signsIn(newPhone());
    request = fakeRequest();
    const phone = newPhone();

    expect(await open(local(phone))).toMatchObject({ error: "tooManyTries", phone: local(phone) });

    expect(await users(phone)).toEqual([]);
    expect(await userCount()).toBe(50);
    expect(await sessionCount()).toBe(1);
    expect(request.jar.size).toBe(0);
    expect(printed()).toContain("limit");
  });

  it("never limits existing accounts, new or old", async () => {
    const recent = newPhone();
    const old = newPhone();
    await addUsers(60);
    await getPrisma().user.create({ data: { phone: recent } });
    await getPrisma().user.create({ data: { phone: old, createdAt: new Date(0) } });

    for (const phone of [recent, old]) {
      for (let i = 0; i < 3; i += 1) await signsIn(local(phone));
    }
  });

  it("counts only the last hour", async () => {
    await addUsers(200, new Date(Date.now() - 61 * 60_000));
    await addUsers(49, new Date(Date.now() - 59 * 60_000));
    await signsIn(newPhone());
    expect(await open(newPhone())).toMatchObject({ error: "tooManyTries" });
  });

  it.each([
    ["one place left", 49, 12],
    ["an empty database", 0, 65],
  ])("holds for requests at the same time (%s)", async (_name, existing, calls) => {
    await addUsers(existing);
    const results = await Promise.all(
      Array.from({ length: calls }, () =>
        requests.run(fakeRequest(), () =>
          open(local(newPhone())).then(
            (state) => state.error,
            (error: { digest?: string }) => (error.digest ? "signed in" : "threw"),
          ),
        ),
      ),
    );

    const made = MAX_NEW_OPEN_USERS_PER_HOUR - existing;
    expect(results.filter((r) => r === "signed in")).toHaveLength(made);
    expect(results.filter((r) => r === "tooManyTries")).toHaveLength(calls - made);
    expect(await userCount()).toBe(50);
    expect(await sessionCount()).toBe(made);
  }, 30_000);
});

describe("the cap of 20 sessions per account", () => {
  const account = (phone = newPhone()) => getPrisma().user.create({ data: { phone } });
  /** Sessions made 1, 2, ... minutes ago: `<name>-1` is the newest. */
  const addSessions = (userId: string, count: number, name = userId) =>
    getPrisma().session.createMany({
      data: Array.from({ length: count }, (_, i) => ({
        tokenHash: `${name}-${i + 1}`,
        userId,
        createdAt: new Date(Date.now() - (i + 1) * 60_000),
        expiresAt: new Date(Date.now() + 3_600_000),
      })),
    });
  const hashes = async (userId: string) =>
    (await getPrisma().session.findMany({ where: { userId } })).map((s) => s.tokenHash).sort();
  const currentHash = () =>
    createHash("sha256").update(request.jar.get("session")!.value).digest("hex");
  const named = (name: string, count: number) =>
    Array.from({ length: count }, (_, i) => `${name}-${i + 1}`);

  it.each([0, 18, 19])("removes nothing with %i earlier sign-ins", async (count) => {
    const user = await account();
    await addSessions(user.id, count, "s");
    await signsIn(user.phone);
    expect(await hashes(user.id)).toEqual([...named("s", count), currentHash()].sort());
  });

  it.each([20, 21, 45])(
    "keeps the current one and the 19 newest of %i earlier sign-ins",
    async (count) => {
      const user = await account();
      await addSessions(user.id, count, "s");

      await signsIn(user.phone);

      expect(await hashes(user.id)).toEqual([...named("s", 19), currentHash()].sort());
      expect(await getCurrentUser()).toMatchObject({ id: user.id });
    },
  );

  it("touches no other account's sessions", async () => {
    const user = await account();
    const other = await account();
    await addSessions(user.id, 25, "mine");
    // Older than all of the first account's, and more than the cap.
    await addSessions(other.id, 30, "other");
    await getPrisma().session.updateMany({
      where: { userId: other.id },
      data: { createdAt: new Date(0) },
    });

    await signsIn(user.phone);

    expect(await hashes(user.id)).toHaveLength(20);
    expect(await hashes(other.id)).toEqual(named("other", 30).sort());
  });

  it("stays at 20 over many sign-ins, always with the last one", async () => {
    const user = await account();
    const made: string[] = [];
    for (let i = 0; i < 25; i += 1) {
      request = fakeRequest(); // Another device each time.
      await signsIn(user.phone);
      made.push(currentHash());
    }
    expect(await hashes(user.id)).toEqual(made.slice(-20).sort());
  }, 20_000);

  it("is at most 20 after sign-ins at the same time", async () => {
    const user = await account();
    await addSessions(user.id, 15, "s");
    await Promise.allSettled(
      Array.from({ length: 30 }, () => requests.run(fakeRequest(), () => open(user.phone))),
    );
    expect(await hashes(user.id)).toHaveLength(20);
    expect(printed()).not.toContain("Sign-in failed");
  }, 20_000);

  it.each(["firebase", "code"])("is not applied in %s mode", async (mode) => {
    vi.stubEnv("SIGN_IN_MODE", mode);
    const user = await account();
    await addSessions(user.id, 25, "s");

    if (mode === "firebase") {
      const key = await makeKey("kid-cap");
      vi.stubGlobal("fetch", vi.fn<typeof fetch>(async () => Response.json({ keys: [key.jwk] })));
      vi.stubEnv("FIREBASE_PROJECT_ID", PROJECT);
      const token = await sign(key, claims(user.phone, Math.floor(Date.now() / 1000)));
      await expect(firebaseSignInAction(token, "/")).rejects.toMatchObject(redirectTo("/"));
    } else {
      await signInAction(previous, form({ intent: "send", phone: user.phone }));
      const line = logs.flatMap((spy) => spy.mock.calls).map(String).join("\n");
      const code = /: (\d{6})/.exec(line)![1];
      for (const spy of logs) spy.mockClear(); // The console SMS provider prints the number.
      await expect(
        signInAction(previous, form({ intent: "verify", step: "code", phone: user.phone, code })),
      ).rejects.toMatchObject(redirectTo("/"));
    }

    expect(await hashes(user.id)).toHaveLength(26);
  });
});

it("signs in an existing account while the lock for new ones is held", async () => {
  const phone = newPhone();
  await getPrisma().user.create({ data: { phone } });
  const holder = new Client({ connectionString: url });
  await holder.connect();
  try {
    await holder.query("BEGIN");
    await holder.query("SELECT pg_advisory_xact_lock(1, 0)");
    await signsIn(local(phone));
  } finally {
    await holder.end();
  }
}, 4_000);

describe("the SQL of the README that ends the test", () => {
  const section = readFileSync("README.md", "utf8").split("### Open mode, for testing only")[1];
  const blocks = [...section.split("\n## ")[0].matchAll(/```sql\n([\s\S]*?)```/g)].map((m) => m[1]);
  const statements = (sql: string) => sql.split(";").map((s) => s.trim()).filter(Boolean);

  /** One statement after another, going on after errors, as psql does. */
  async function paste(sql: string) {
    const client = new Client({ connectionString: url });
    await client.connect();
    const errors: string[] = [];
    try {
      for (const statement of statements(sql)) {
        await client.query(statement).catch((error: Error) => void errors.push(error.message));
      }
    } finally {
      await client.end();
    }
    return errors;
  }

  const names = async (table: "User" | "Household" | "GroceryList") =>
    (await run(url, `SELECT name FROM "${table}" ORDER BY name`)).map((row) => row.name);

  async function testData() {
    const person = (name: string, createdAt: string) =>
      getPrisma().user.create({ data: { phone: newPhone(), name, createdAt: new Date(createdAt) } });
    const before = await person("before", "2026-03-01T09:59:00+03:00");
    const atStart = await person("start", "2026-03-01T10:00:00+03:00");
    const during = await person("during", "2026-03-02T12:00:00+03:00");
    await person("atEnd", "2026-03-05T18:00:00+03:00");
    for (const [name, members] of [
      ["mixed", [before, during]],
      ["testOnly", [atStart]],
    ] as const) {
      await getPrisma().household.create({
        data: {
          id: crypto.randomUUID(),
          name,
          members: { create: members.map((user) => ({ userId: user.id })) },
          lists: { create: { name: `${name} list` } },
        },
      });
    }
    await getPrisma().session.create({
      data: { tokenHash: "x", userId: before.id, expiresAt: new Date(Date.now() + 60_000) },
    });
  }

  const fill = (sql: string) =>
    sql
      .replace("START_OF_TEST", "2026-03-01 10:00+03")
      .replace("END_OF_TEST", "2026-03-05 18:00+03");

  it("has the two blocks", () => {
    expect(blocks).toHaveLength(2);
    expect(blocks[1]).toContain("START_OF_TEST");
    expect(blocks[1]).toContain("END_OF_TEST");
  });

  it("with real times deletes the test accounts and empty households only", async () => {
    await testData();

    expect(await paste(blocks[0])).toEqual([]);
    expect(await sessionCount()).toBe(0);
    expect(await paste(fill(blocks[1]))).toEqual([]);

    expect(await names("User")).toEqual(["atEnd", "before"]);
    expect(await names("Household")).toEqual(["mixed"]);
    expect(await names("GroceryList")).toEqual(["mixed list"]);
  });

  it("with the placeholders left in deletes nothing", async () => {
    await testData();

    const errors = await paste(blocks[1]);

    expect(errors[0]).toContain("START_OF_TEST");
    expect(await names("User")).toEqual(["atEnd", "before", "during", "start"]);
    expect(await names("Household")).toEqual(["mixed", "testOnly"]);
  });

  it("with the placeholders left in deletes nothing when sent as one query", async () => {
    await testData();
    await expect(run(url, blocks[1])).rejects.toThrow("START_OF_TEST");
    expect(await userCount()).toBe(4);
  });
});
