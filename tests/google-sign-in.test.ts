// Sign-in with Google: which tokens are accepted, and which account they open.
// The keys are self-made and served where Google's would be.
import { AsyncLocalStorage } from "node:async_hooks";
import { createHmac, randomUUID } from "node:crypto";
import { inspect } from "node:util";
import type { JWTVerifyGetKey } from "jose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

import { firebaseSignInAction } from "@/auth/actions";
import { smsSignIn } from "@/auth/config";
import { normalizeEmail } from "@/auth/email";
import { verifyFirebaseToken } from "@/auth/firebase";
import { formatContact } from "@/auth/phone";
import { getCurrentUser } from "@/auth/session";
import { getPrisma } from "@/lib/prisma";

import { fakeRequest, randomPhone } from "./auth-helpers";
import { claims, encode, keySet, makeKey, PROJECT, sign, type Key } from "./firebase-helpers";
import { resetSharedClient } from "./test-database";

const requests = new AsyncLocalStorage<ReturnType<typeof fakeRequest>>();
let request = fakeRequest();
const current = () => requests.getStore() ?? request;
vi.mock("next/headers", () => ({
  cookies: async () => current().cookies,
  headers: async () => current().headers,
}));

let key: Key;
let other: Key;
let keys: JWTVerifyGetKey;
let logs: MockInstance[];
/** What no line of the log may hold. */
let secrets: string[];
const google = vi.fn<typeof fetch>(async () => Response.json({ keys: [key.jwk] }));

beforeAll(async () => {
  key = await makeKey("kid-1");
  other = await makeKey("kid-1");
  keys = keySet(key);
});

beforeEach(() => {
  request = fakeRequest();
  secrets = [];
  vi.stubEnv("SIGN_IN_MODE", "firebase");
  vi.stubEnv("FIREBASE_PROJECT_ID", PROJECT);
  vi.stubEnv("SMS_SIGN_IN", undefined);
  vi.stubGlobal("fetch", google);
  logs = (["log", "info", "warn", "error", "debug"] as const).map((level) =>
    vi.spyOn(console, level).mockImplementation(() => {}),
  );
});

afterEach(() => {
  const text = printed();
  for (const secret of secrets) expect(text.toLowerCase()).not.toContain(secret.toLowerCase());
  expect(text).not.toContain("eyJ");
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
const newEmail = () => `person-${randomUUID()}@example.com`;
const newSub = () => `google-uid-${randomUUID()}`;

/** The claims of a good Google sign-in. A value of undefined leaves the claim out. */
const googleClaims = (sub: string, email: unknown, changes: Record<string, unknown> = {}) =>
  claims("", seconds(), {
    phone_number: undefined,
    sub,
    email,
    email_verified: true,
    firebase: { sign_in_provider: "google.com" },
    ...changes,
  });

async function tokenFor(sub: string, email: unknown, changes: Record<string, unknown> = {}) {
  if (typeof email === "string" && email.length > 5) secrets.push(email.trim());
  secrets.push(sub);
  return sign(key, googleClaims(sub, email, changes));
}

const verify = (token: string) => verifyFirebaseToken(token, { keys });
const invalid = { ok: false, error: "invalidToken" };

describe("a Google token", () => {
  it("gives the Firebase user ID and the email in lower case, also with SMS off", async () => {
    const token = await tokenFor("google-uid-1", "  First.Last+Shop@Example.COM ");
    expect(await verify(token)).toEqual({
      ok: true,
      googleId: "google-uid-1",
      email: "first.last+shop@example.com",
    });
  });

  it("needs no phone number, and one in it is not used", async () => {
    const token = await tokenFor("google-uid-2", "a@example.com", { phone_number: "+966501234567" });
    expect(await verify(token)).toEqual({ ok: true, googleId: "google-uid-2", email: "a@example.com" });
  });

  it.each<[string, unknown]>([
    ["false", false],
    ["missing", undefined],
    ["the text true", "true"],
    ["1", 1],
    ["null", null],
  ])("is refused when email_verified is %s", async (_name, value) => {
    const token = await tokenFor(newSub(), newEmail(), { email_verified: value });
    expect(await verify(token)).toEqual(invalid);
  });

  it.each<[string, unknown]>([
    ["missing", undefined],
    ["null", null],
    ["empty", ""],
    ["a number", 5],
    ["a list", ["a@example.com"]],
    ["without an @", "example.com"],
    ["without a domain dot", "a@example"],
    ["with two @", "a@b@example.com"],
    ["with a space", "a b@example.com"],
    ["with a line break inside", "a@exam\nple.com"],
    ["with a letter outside ASCII", "аdmin@example.com"], // A Cyrillic "а".
    ["with the Kelvin sign", "\u212a@example.com"],
    ["too long", `${"a".repeat(250)}@example.com`],
  ])("is refused when the email is %s", async (_name, email) => {
    expect(await verify(await tokenFor(newSub(), email))).toEqual(invalid);
  });

  it.each<[string, Record<string, unknown>]>([
    ["another audience", { aud: "other-project" }],
    ["an audience list", { aud: [PROJECT] }],
    ["another issuer", { iss: "https://accounts.google.com" }],
    ["an expired token", { exp: 1 }],
    ["no sub", { sub: undefined }],
    ["a sign-in over 5 minutes ago", { auth_time: Math.floor(Date.now() / 1000) - 400 }],
    ["no auth_time", { auth_time: undefined }],
    ["another provider", { firebase: { sign_in_provider: "password" } }],
  ])("passes the same checks as any other: %s", async (_name, changes) => {
    expect(await verify(await tokenFor(newSub(), newEmail(), changes))).toEqual(invalid);
  });

  it("is refused with another key, another algorithm or no signature", async () => {
    const payload = googleClaims(newSub(), newEmail());
    expect(await verify(await sign(other, payload))).toEqual(invalid);
    const input = `${encode({ alg: "HS256", kid: "kid-1" })}.${encode(payload)}`;
    const hmac = createHmac("sha256", JSON.stringify(key.jwk)).update(input).digest("base64url");
    expect(await verify(`${input}.${hmac}`)).toEqual(invalid);
    expect(await verify(`${encode({ alg: "none", kid: "kid-1" })}.${encode(payload)}.`)).toEqual(invalid);
  });

  it("is not accepted in code mode", async () => {
    vi.stubEnv("SIGN_IN_MODE", "code");
    expect(await verify(await tokenFor(newSub(), newEmail()))).toEqual({
      ok: false,
      error: "unavailable",
    });
  });
});

describe("a phone token and SMS_SIGN_IN", () => {
  const PHONE = "+966501234567";
  const phoneToken = () => sign(key, claims(PHONE, seconds()));

  it.each([undefined, "", "off", "ON", "yes", "true", "1"])("is refused with %j", async (value) => {
    vi.stubEnv("SMS_SIGN_IN", value);
    expect(await verify(await phoneToken())).toEqual({ ok: false, error: "unavailable" });
    expect(smsSignIn()).toBe(false);
  });

  it.each(["on", " on "])("is accepted with %j", async (value) => {
    vi.stubEnv("SMS_SIGN_IN", value);
    expect(await verify(await phoneToken())).toEqual({ ok: true, phone: PHONE });
  });

  it("follows the setting as it is now, without a restart", async () => {
    const token = await phoneToken();
    vi.stubEnv("SMS_SIGN_IN", "on");
    expect((await verify(token)).ok).toBe(true);
    vi.stubEnv("SMS_SIGN_IN", "off");
    expect((await verify(token)).ok).toBe(false);
  });

  it("is checked first: a forged one is invalid, whatever the setting", async () => {
    expect(await verify(await sign(other, claims(PHONE, seconds())))).toEqual(invalid);
  });

  it("makes no account and no session while off", async () => {
    const phone = randomPhone();
    secrets.push(phone.slice(4));
    const token = await sign(key, claims(phone, seconds()));

    expect(await firebaseSignInAction(token, "/")).toEqual({ error: "unavailable" });

    expect(await getPrisma().user.count({ where: { phone } })).toBe(0);
    expect(request.jar.size).toBe(0);
  });
});

describe("normalizeEmail", () => {
  it.each([
    ["A@Example.com", "a@example.com"],
    ["  a.b-c_d+e@sub.example.co  ", "a.b-c_d+e@sub.example.co"],
    ["o'brien@example.com", "o'brien@example.com"],
    [`${"a".repeat(242)}@example.com`, `${"a".repeat(242)}@example.com`], // 254.
  ])("reads %j", (input, email) => {
    expect(normalizeEmail(input)).toBe(email);
  });

  it.each(["", "@example.com", "a@", "a@.com", `${"a".repeat(243)}@example.com`, "a\u0000@example.com"])(
    "refuses %j",
    (input) => {
      expect(normalizeEmail(input)).toBeNull();
    },
  );
});

it("formatContact shows the number, or else the email", () => {
  expect(formatContact({ phone: "+966501234567", email: null })).toBe("+966 50 123 4567");
  expect(formatContact({ phone: null, email: "a@example.com" })).toBe("a@example.com");
});

const signInAs = async (sub: string, email: string, next = "/") =>
  firebaseSignInAction(await tokenFor(sub, email), next);
const redirected = { digest: expect.stringContaining("NEXT_REDIRECT;replace;/;") };
const byGoogleId = (googleId: string) => getPrisma().user.findMany({ where: { googleId } });
const sessionsOf = (userId: string) => getPrisma().session.count({ where: { userId } });
const userIn = async (browser: ReturnType<typeof fakeRequest>) =>
  requests.run(browser, () => getCurrentUser());

describe("the account of a Google sign-in", () => {
  it("is made on the first sign-in, with the email and no number", async () => {
    const sub = newSub();
    const email = newEmail();

    await expect(signInAs(sub, email.toUpperCase())).rejects.toMatchObject(redirected);

    const users = await byGoogleId(sub);
    expect(users).toMatchObject([{ googleId: sub, email, phone: null, name: null }]);
    expect(await sessionsOf(users[0].id)).toBe(1);
    expect(await getCurrentUser()).toEqual({ id: users[0].id, phone: null, email, name: null });
  });

  it("is the same one later, found by the Firebase user ID", async () => {
    const sub = newSub();
    const email = newEmail();
    await expect(signInAs(sub, email)).rejects.toMatchObject(redirected);
    const [first] = await byGoogleId(sub);
    await getPrisma().user.update({ where: { id: first.id }, data: { name: "Sara" } });

    request = fakeRequest();
    await expect(signInAs(sub, email)).rejects.toMatchObject(redirected);

    expect(await byGoogleId(sub)).toEqual([{ ...first, name: "Sara" }]);
    expect(await sessionsOf(first.id)).toBe(2);
  });

  it("takes a changed email", async () => {
    const sub = newSub();
    const before = newEmail();
    const after = newEmail();
    await expect(signInAs(sub, before)).rejects.toMatchObject(redirected);
    const [first] = await byGoogleId(sub);

    await expect(signInAs(sub, after)).rejects.toMatchObject(redirected);

    expect(await byGoogleId(sub)).toMatchObject([{ id: first.id, email: after }]);
    expect(await getPrisma().user.count({ where: { email: before } })).toBe(0);
  });

  it("is refused for a new sign-in with another account's email, which is not taken over", async () => {
    const email = newEmail();
    const owner = newSub();
    await expect(signInAs(owner, email)).rejects.toMatchObject(redirected);
    const [first] = await byGoogleId(owner);
    const intruder = newSub();
    request = fakeRequest();

    expect(await signInAs(intruder, email.toUpperCase())).toEqual({ error: "emailTaken" });

    expect(await byGoogleId(intruder)).toEqual([]);
    expect(await byGoogleId(owner)).toEqual([first]);
    expect(await sessionsOf(first.id)).toBe(1);
    expect(request.jar.size).toBe(0);
  });

  it("is kept with its old email when the new one is another account's", async () => {
    const [mine, theirs] = [newSub(), newSub()];
    const [oldEmail, taken] = [newEmail(), newEmail()];
    await expect(signInAs(mine, oldEmail)).rejects.toMatchObject(redirected);
    await expect(signInAs(theirs, taken)).rejects.toMatchObject(redirected);
    const [them] = await byGoogleId(theirs);
    const browser = fakeRequest();

    await requests.run(browser, async () => {
      await expect(signInAs(mine, taken)).rejects.toMatchObject(redirected);
    });

    const [me] = await byGoogleId(mine);
    expect(me.email).toBe(oldEmail);
    expect(await userIn(browser)).toMatchObject({ id: me.id, email: oldEmail });
    expect(await byGoogleId(theirs)).toEqual([them]);
    expect(printed()).toContain("another account's and was not saved");
  });

  it("is one account for first sign-ins at the same time", async () => {
    for (let round = 0; round < 3; round += 1) {
      const sub = newSub();
      const token = await tokenFor(sub, newEmail());
      const browsers = Array.from({ length: 8 }, fakeRequest);

      const results = await Promise.allSettled(
        browsers.map((browser) => requests.run(browser, () => firebaseSignInAction(token, "/"))),
      );

      for (const result of results) {
        expect(result).toMatchObject({ status: "rejected", reason: redirected });
      }
      const users = await byGoogleId(sub);
      expect(users).toHaveLength(1);
      expect(await sessionsOf(users[0].id)).toBe(8);
    }
  });

  it("is one account when different people with one email sign in at the same time", async () => {
    for (let round = 0; round < 3; round += 1) {
      const email = newEmail();
      const subs = Array.from({ length: 4 }, newSub);
      const tokens = await Promise.all(subs.map((sub) => tokenFor(sub, email)));

      const results = await Promise.allSettled(
        tokens.map((token) => requests.run(fakeRequest(), () => firebaseSignInAction(token, "/"))),
      );

      const answers = results.map((r) => (r.status === "fulfilled" ? r.value : "signed in"));
      expect(answers.filter((a) => a === "signed in")).toHaveLength(1);
      expect(answers.filter((a) => a !== "signed in")).toEqual(Array(3).fill({ error: "emailTaken" }));
      expect(await getPrisma().user.count({ where: { email } })).toBe(1);
    }
  });

  it("is not the account of a phone sign-in, even for one Firebase user ID", async () => {
    vi.stubEnv("SMS_SIGN_IN", "on");
    const sub = newSub();
    const phone = randomPhone();
    secrets.push(phone.slice(4));
    const phoneBrowser = fakeRequest();
    await requests.run(phoneBrowser, async () => {
      const token = await sign(key, claims(phone, seconds(), { sub, email: "x@example.com" }));
      await expect(firebaseSignInAction(token, "/")).rejects.toMatchObject(redirected);
    });
    await expect(signInAs(sub, newEmail())).rejects.toMatchObject(redirected);

    const byPhone = await userIn(phoneBrowser);
    const byGoogle = await userIn(request);
    expect(byPhone).toMatchObject({ phone, email: null });
    expect(byGoogle).toMatchObject({ phone: null });
    expect(byGoogle!.id).not.toBe(byPhone!.id);
    expect(await getPrisma().user.findUnique({ where: { id: byPhone!.id } })).toMatchObject({ googleId: null });
  });

  it.each(["not verified", "no email"])("is not made when the email is %s", async (what) => {
    const sub = newSub();
    const token =
      what === "no email"
        ? await tokenFor(sub, undefined)
        : await tokenFor(sub, newEmail(), { email_verified: false });

    expect(await firebaseSignInAction(token, "/")).toEqual({ error: "invalidToken" });

    expect(await byGoogleId(sub)).toEqual([]);
    expect(request.jar.size).toBe(0);
  });

  it("logs only the name of a database error", async () => {
    const email = newEmail();
    const token = await tokenFor(newSub(), email);
    const failure = new Error(`Unique constraint on email ${email}, token ${token}`);
    failure.name = "PrismaClientKnownRequestError";
    const transaction = vi.spyOn(getPrisma(), "$transaction").mockRejectedValue(failure);

    expect(await firebaseSignInAction(token, "/")).toEqual({ error: "unavailable" });

    transaction.mockRestore();
    expect(printed()).toContain("PrismaClientKnownRequestError");
  });
});
