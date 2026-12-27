import { createHmac, createSign, KeyObject } from "node:crypto";
import { inspect } from "node:util";
import { CompactSign, errors, exportSPKI, type JWTVerifyGetKey } from "jose";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

import { signInMode } from "@/auth/config";
import { verifyFirebaseToken } from "@/auth/firebase";

import { claims, encode, keySet, makeKey, PROJECT, sign, type Key } from "./firebase-helpers";

const PHONE = "+966501234567";
// With a part of a second, which the check must round down.
const NOW_DATE = new Date("2026-06-01T12:00:00.900Z");
const NOW = Math.floor(NOW_DATE.getTime() / 1000);
const TOLERANCE = 30;
const MAX_AGE = 300;

let key: Key;
let other: Key;
let keys: JWTVerifyGetKey;
let logs: MockInstance[];
let used: string[] = [];

beforeAll(async () => {
  key = await makeKey("kid-1");
  other = await makeKey("kid-1"); // Same name, another key.
  keys = keySet(key);
});

beforeEach(() => {
  vi.stubEnv("SIGN_IN_MODE", "firebase");
  vi.stubEnv("FIREBASE_PROJECT_ID", PROJECT);
  // These are about sign-in by phone, which is off without this.
  vi.stubEnv("SMS_SIGN_IN", "on");
  logs = (["log", "info", "warn", "error", "debug"] as const).map((level) =>
    vi.spyOn(console, level).mockImplementation(() => {}),
  );
  used = [];
});

afterEach(() => {
  // No failure, and no success, may put the token or what is in it into a log.
  const printed = logs
    .flatMap((spy) => spy.mock.calls)
    .flat()
    .map((value) => inspect(value, { depth: 10 }))
    .join("\n");
  for (const token of used) {
    for (const part of token.split(".").filter((part) => part.length > 12)) {
      expect(printed).not.toContain(part);
    }
  }
  expect(printed).not.toMatch(/SECRET|50\s?123\s?4567|\+9\d{6}|\+1415|eyJ/);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const verify = (token: unknown, options: { keys?: JWTVerifyGetKey; now?: Date } = {}) => {
  if (typeof token === "string") used.push(token);
  return verifyFirebaseToken(token, { keys, now: NOW_DATE, ...options });
};
const token = (changes: Record<string, unknown> = {}, header: Record<string, unknown> = {}) =>
  sign(key, claims(PHONE, NOW, changes), header);

const ok = { ok: true, phone: PHONE };
const invalid = { ok: false, error: "invalidToken" };
const notAllowed = { ok: false, error: "numberNotAllowed" };
const unavailable = { ok: false, error: "unavailable" };

describe("a good token", () => {
  it("gives the phone number", async () => {
    expect(await verify(await token())).toEqual(ok);
  });

  it("works with more claims and a padded project ID setting", async () => {
    vi.stubEnv("FIREBASE_PROJECT_ID", `  ${PROJECT}\n`);
    vi.stubEnv("SIGN_IN_MODE", " firebase ");
    expect(await verify(await token({ email: "SECRET@example.com", user_id: "x" }))).toEqual(ok);
  });

  it("is checked against the real clock if none is given", async () => {
    const now = Math.floor(Date.now() / 1000);
    const fresh = await sign(key, claims(PHONE, now));
    expect(await verifyFirebaseToken(fresh, { keys })).toEqual(ok);
    const old = await sign(key, claims(PHONE, now, { auth_time: now - 3600 }));
    expect(await verifyFirebaseToken(old, { keys })).toEqual(invalid);
  });
});

describe("signature and algorithm", () => {
  it("refuses a token signed with another key", async () => {
    expect(await verify(await sign(other, claims(PHONE, NOW)))).toEqual(invalid);
  });

  it("refuses a changed payload under a good signature", async () => {
    const [header, , signature] = (await token()).split(".");
    const forged = `${header}.${encode(claims("+966509999999", NOW))}.${signature}`;
    expect(await verify(forged)).toEqual(invalid);
  });

  it.each([
    ["an unknown kid", "kid-2"],
    ["no kid", undefined],
    ["an empty kid", ""],
    ["a kid that is not text", 7],
  ])("refuses %s", async (_name, kid) => {
    expect(await verify(await token({}, { kid }))).toEqual(invalid);
  });

  it("refuses no kid even if there is only one key to try", async () => {
    const anyKey: JWTVerifyGetKey = async () => key.publicKey;
    expect(await verify(await token({}, { kid: undefined }), { keys: anyKey })).toEqual(invalid);
  });

  it("refuses HS256, also signed with the public key as the secret", async () => {
    const pem = await exportSPKI(key.publicKey);
    for (const secret of [pem, JSON.stringify(key.jwk), "a-secret-of-thirty-two-characters!!"]) {
      const input = `${encode({ alg: "HS256", kid: "kid-1" })}.${encode(claims(PHONE, NOW))}`;
      const forged = `${input}.${createHmac("sha256", secret).update(input).digest("base64url")}`;
      expect(await verify(forged)).toEqual(invalid);
      // Also when the keys would hand out that secret.
      const bytes: JWTVerifyGetKey = async () => new TextEncoder().encode(secret);
      expect(await verify(forged, { keys: bytes })).toEqual(invalid);
    }
  });

  it.each(["none", "None", "NONE"])("refuses alg %s, as the emulator uses", async (alg) => {
    const payload = encode(claims(PHONE, NOW));
    const head = encode({ alg, kid: "kid-1" });
    expect(await verify(`${head}.${payload}.`)).toEqual(invalid);
    expect(await verify(`${head}.${payload}.abc`)).toEqual(invalid);
  });

  it("refuses an unknown critical header, also under a good signature", async () => {
    // Signed by hand: jose would not sign a header that it does not know.
    const signed = (header: Record<string, unknown>) => {
      const input = `${encode({ alg: "RS256", kid: "kid-1", ...header })}.${encode(claims(PHONE, NOW))}`;
      const signature = createSign("RSA-SHA256").update(input).sign(KeyObject.from(key.privateKey));
      return `${input}.${signature.toString("base64url")}`;
    };
    // The same signing without it is accepted, so the signature is not what fails.
    expect(await verify(signed({ x: 1 }))).toEqual(ok);
    expect(await verify(signed({ crit: ["x"], x: 1 }))).toEqual(invalid);
  });
});

describe("claims", () => {
  it.each<[string, Record<string, unknown>]>([
    ["another audience", { aud: "other-project" }],
    ["an audience list with this project", { aud: [PROJECT, "other-project"] }],
    ["an audience list of only this project", { aud: [PROJECT] }],
    ["no audience", { aud: undefined }],
    ["another issuer", { iss: "https://securetoken.google.com/other-project" }],
    ["the project as issuer", { iss: PROJECT }],
    ["an issuer list", { iss: [`https://securetoken.google.com/${PROJECT}`] }],
    ["no issuer", { iss: undefined }],
    ["no exp", { exp: undefined }],
    ["exp as text", { exp: String(NOW + 3600) }],
    ["a long expired exp", { exp: NOW - 3600 }],
    ["no iat", { iat: undefined }],
    ["iat as text", { iat: String(NOW) }],
    ["iat far in the future", { iat: NOW + 3600 }],
    ["nbf in the future", { nbf: NOW + 3600 }],
    ["no sub", { sub: undefined }],
    ["an empty sub", { sub: "" }],
    ["a sub that is not text", { sub: 123 }],
    ["no auth_time", { auth_time: undefined }],
    ["auth_time as text", { auth_time: String(NOW) }],
    ["a null auth_time", { auth_time: null }],
    ["a long past auth_time", { auth_time: NOW - 86_400 }],
    ["auth_time far in the future", { auth_time: NOW + 3600 }],
    ["no firebase claim", { firebase: undefined }],
    ["a null firebase claim", { firebase: null }],
    ["a firebase claim that is text", { firebase: "phone" }],
    ["no provider", { firebase: {} }],
    ["a password sign-in", { firebase: { sign_in_provider: "password" } }],
    ["a Google sign-in without a verified email", { firebase: { sign_in_provider: "google.com" } }],
    ["a custom token", { firebase: { sign_in_provider: "custom" } }],
    ["an anonymous sign-in", { firebase: { sign_in_provider: "anonymous" } }],
    ["a provider list", { firebase: { sign_in_provider: ["phone"] } }],
    ["no phone number", { phone_number: undefined }],
    ["an empty phone number", { phone_number: "" }],
    ["a phone number as a number", { phone_number: 966501234567 }],
    ["a phone list", { phone_number: [PHONE] }],
    ["a local form", { phone_number: "0501234567" }],
    ["no plus", { phone_number: "966501234567" }],
    ["spaces", { phone_number: "+966 50 123 4567" }],
    ["a trailing line break", { phone_number: `${PHONE}\n` }],
    ["Arabic digits", { phone_number: "+٩٦٦٥٠١٢٣٤٥٦٧" }],
    ["text after the number", { phone_number: `${PHONE};x` }],
    ["a very long number", { phone_number: "+9665012345678901234" }],
  ])("refuses %s", async (_name, changes) => {
    expect(await verify(await token(changes))).toEqual(invalid);
  });

  it.each<[string, Record<string, unknown>, boolean]>([
    ["exp just within the tolerance", { exp: NOW - TOLERANCE + 1 }, true],
    ["exp at the end of the tolerance", { exp: NOW - TOLERANCE }, false],
    ["iat at the end of the tolerance", { iat: NOW + TOLERANCE }, true],
    ["iat past the tolerance", { iat: NOW + TOLERANCE + 1 }, false],
    ["auth_time at the end of the tolerance", { auth_time: NOW + TOLERANCE }, true],
    ["auth_time past the tolerance", { auth_time: NOW + TOLERANCE + 1 }, false],
    ["a sign-in of 5 minutes", { auth_time: NOW - MAX_AGE }, true],
    ["a sign-in of 5 minutes and the tolerance", { auth_time: NOW - MAX_AGE - TOLERANCE }, true],
    ["a sign-in a second older", { auth_time: NOW - MAX_AGE - TOLERANCE - 1 }, false],
    // A refreshed token has a new iat, but the old auth_time.
    ["a fresh token of an old sign-in", { iat: NOW, auth_time: NOW - 3600 }, false],
  ])("%s", async (_name, changes, accepted) => {
    expect(await verify(await token(changes))).toEqual(accepted ? ok : invalid);
  });

  it("refuses a signed payload that is not an object", async () => {
    for (const payload of ["not json", "[1]", "null", '"text"']) {
      const signed = await new CompactSign(new TextEncoder().encode(payload))
        .setProtectedHeader({ alg: "RS256", kid: "kid-1" })
        .sign(key.privateKey);
      expect(await verify(signed)).toEqual(invalid);
    }
  });
});

describe("what is not a token", () => {
  it.each<[string, unknown]>([
    ["undefined", undefined],
    ["null", null],
    ["a number", 12345],
    ["true", true],
    ["an object", { token: "x" }],
    ["a list", ["a.b.c"]],
    ["empty text", ""],
    ["a word", "junk"],
    ["three words", "a.b.c"],
    ["dots", ".."],
    ["five parts", "a.b.c.d.e"],
    ["broken JSON", `${Buffer.from("{").toString("base64url")}.e30.abc`],
    ["a very long text", "a".repeat(1_000_000)],
  ])("refuses %s", async (_name, value) => {
    expect(await verify(value)).toEqual(invalid);
  });

  it("takes a good token of up to 4096 characters and no longer one", async () => {
    let pad = 2400;
    let fits = await token({ pad: "x".repeat(pad) });
    let tooLong = fits;
    expect(fits.length).toBeLessThanOrEqual(4096);
    while (tooLong.length <= 4096) {
      fits = tooLong;
      tooLong = await token({ pad: "x".repeat(++pad) });
    }
    expect(fits.length).toBeGreaterThan(4093);
    const spy = vi.fn(keys);

    expect(await verify(fits)).toEqual(ok);
    expect(await verify(tooLong, { keys: spy })).toEqual(invalid);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("phone numbers", () => {
  it.each([
    ["a number of the Emirates", "+971501234567"],
    ["a US number", "+14155552671"],
    ["an Egyptian number", "+201001234567"],
    ["a Saudi landline", "+966112345678"],
    ["a Saudi number that is too short", "+96650123"],
    ["a Saudi number with the trunk zero", "+9660501234567"],
  ])("does not allow %s", async (_name, phone) => {
    expect(await verify(await token({ phone_number: phone }))).toEqual(notAllowed);
  });

  it("checks the token before the number", async () => {
    const forged = await sign(other, claims("+14155552671", NOW));
    expect(await verify(forged)).toEqual(invalid);
  });
});

describe("keys that cannot be had", () => {
  it.each<[string, () => never]>([
    ["unreachable", () => { throw new TypeError("fetch failed SECRET"); }],
    ["a timeout", () => { throw new errors.JWKSTimeout(); }],
    ["a bad answer", () => { throw new errors.JOSEError("Expected 200 OK SECRET"); }],
    ["a broken key set", () => { throw new errors.JWKSInvalid(); }],
    ["not even an error", () => { throw "SECRET"; }],
  ])("is unavailable if they are %s", async (_name, fail) => {
    expect(await verify(await token(), { keys: async () => fail() })).toEqual(unavailable);
  });

  // The real keys of the module, with only the network replaced.
  async function withGoogle(answer: typeof fetch, run: (check: typeof verifyFirebaseToken) => Promise<void>) {
    vi.resetModules();
    vi.stubGlobal("fetch", answer);
    const fresh = await import("@/auth/firebase");
    await run(fresh.verifyFirebaseToken);
  }

  const real = async (check: typeof verifyFirebaseToken, value: string) => {
    used.push(value);
    return check(value, { now: NOW_DATE });
  };

  it("fetches Google's keys once and accepts a token signed with one", async () => {
    const answer = vi.fn<typeof fetch>(async () => Response.json({ keys: [key.jwk] }));
    await withGoogle(answer, async (check) => {
      expect(await real(check, await token())).toEqual(ok);
      expect(await real(check, await token())).toEqual(ok);
      expect(await real(check, await token({}, { kid: "kid-9" }))).toEqual(invalid);
    });
    expect(answer).toHaveBeenCalledTimes(1);
    expect(String(answer.mock.calls[0][0])).toBe(
      "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com",
    );
  });

  it("fetches the keys again for a new one after 30 seconds, and after an hour", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const start = Date.now();
      const later = (seconds: number) => vi.setSystemTime(start + seconds * 1000);
      const next = await makeKey("kid-2");
      let published = [key.jwk];
      const answer = vi.fn<typeof fetch>(async () => Response.json({ keys: published }));
      await withGoogle(answer, async (check) => {
        const withNext = async () => real(check, await sign(next, claims(PHONE, NOW)));
        expect(await real(check, await token())).toEqual(ok);
        published = [key.jwk, next.jwk];

        later(29);
        expect(await withNext()).toEqual(invalid);
        expect(answer).toHaveBeenCalledTimes(1);

        later(31);
        expect(await withNext()).toEqual(ok);
        expect(answer).toHaveBeenCalledTimes(2);

        later(31 + 3599);
        expect(await withNext()).toEqual(ok);
        expect(answer).toHaveBeenCalledTimes(2);

        // A key that Google has withdrawn is gone once the hour is over.
        published = [next.jwk];
        later(31 + 3601);
        expect(await real(check, await token())).toEqual(invalid);
        expect(answer).toHaveBeenCalledTimes(3);
        expect(await withNext()).toEqual(ok);
        expect(answer).toHaveBeenCalledTimes(3);
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it.each<[string, typeof fetch]>([
    ["unreachable", async () => { throw new TypeError("fetch failed"); }],
    ["answering 500", async () => new Response("oops", { status: 500 })],
    ["redirecting", async () => new Response(null, { status: 302, headers: { location: "/x" } })],
    ["not JSON", async () => new Response("<html>")],
    ["not a key set", async () => Response.json({ hello: 1 })],
    ["a broken key", async () => Response.json({ keys: [{ kid: "kid-1", kty: "RSA" }] })],
  ])("is unavailable if Google is %s", async (_name, answer) => {
    await withGoogle(answer, async (check) => {
      expect(await real(check, await token())).toEqual(unavailable);
    });
  });

  it("gives up after 5 seconds without an answer", { timeout: 15_000 }, async () => {
    const silent: typeof fetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        const signal = init!.signal!;
        signal.addEventListener("abort", () => reject(signal.reason));
      });
    await withGoogle(silent, async (check) => {
      const started = Date.now();
      expect(await real(check, await token())).toEqual(unavailable);
      expect(Date.now() - started).toBeGreaterThan(4_000);
      expect(Date.now() - started).toBeLessThan(8_000);
    });
  });
});

describe("settings", () => {
  it.each(["", "  ", "Demo-Grocery", "demo grocery", "demo/grocery", "demo_grocery", "a.b", '"demo"'])(
    "fail closed with the project ID %j",
    async (id) => {
      vi.stubEnv("FIREBASE_PROJECT_ID", id);
      const spy = vi.fn(keys);
      // Also a token made to match the bad setting.
      const made = await token({ aud: id.trim(), iss: `https://securetoken.google.com/${id.trim()}` });
      expect(await verify(made, { keys: spy })).toEqual(unavailable);
      expect(spy).not.toHaveBeenCalled();
    },
  );

  it("fail closed with no project ID at all", async () => {
    vi.stubEnv("FIREBASE_PROJECT_ID", undefined);
    expect(await verify(await token())).toEqual(unavailable);
  });

  it.each([undefined, "", "code", "firebse", "Firebase", "FIREBASE", "firebase,code", "on"])(
    "accept no token with SIGN_IN_MODE %j",
    async (mode) => {
      vi.stubEnv("SIGN_IN_MODE", mode);
      const spy = vi.fn(keys);
      expect(await verify(await token(), { keys: spy })).toEqual(unavailable);
      expect(spy).not.toHaveBeenCalled();
    },
  );

  it.each([
    [undefined, "code"],
    ["", "code"],
    ["  ", "code"],
    ["code", "code"],
    [" code\n", "code"],
    ["firebase", "firebase"],
    ["Code", null],
    ["firebse", null],
    ["code firebase", null],
  ])("read SIGN_IN_MODE %j as %j", (value, mode) => {
    vi.stubEnv("SIGN_IN_MODE", value);
    expect(signInMode()).toBe(mode);
  });
});
