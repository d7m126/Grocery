// Every test that writes SignInCode rows is in this file: the limit for all
// codes counts every row, so parallel files would disturb each other.
import { createHmac } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

import { signInAction } from "@/auth/actions";
import { requestCode, verifyCode } from "@/auth/codes";
import type { SignInState } from "@/auth/sign-in-state";
import { getPrisma } from "@/lib/prisma";

import { fakeRequest, randomPhone } from "./auth-helpers";
import { resetSharedClient } from "./test-database";

let request = fakeRequest();
vi.mock("next/headers", () => ({
  cookies: async () => request.cookies,
  headers: async () => request.headers,
}));

let log: MockInstance<typeof console.log>;
let errorLog: MockInstance<typeof console.error>;
let warnLog: MockInstance<typeof console.warn>;

beforeEach(() => {
  request = fakeRequest();
  log = vi.spyOn(console, "log").mockImplementation(() => {});
  errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
  warnLog = vi.spyOn(console, "warn").mockImplementation(() => {});
  // The codes of the other tests must not use up the limit for everyone.
  vi.stubEnv("SMS_LIMIT_GLOBAL_PER_HOUR", "1000000");
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

afterAll(resetSharedClient);

const printed = () =>
  [...log.mock.calls, ...errorLog.mock.calls, ...warnLog.mock.calls].flat().join("\n");

const rows = (phone: string) =>
  getPrisma().signInCode.findMany({ where: { phone }, orderBy: { createdAt: "asc" } });

/** Moves the codes of a number into the past, instead of waiting. */
async function age(phone: string, seconds: number) {
  for (const row of await rows(phone)) {
    await getPrisma().signInCode.update({
      where: { id: row.id },
      data: {
        createdAt: new Date(row.createdAt.getTime() - seconds * 1000),
        expiresAt: new Date(row.expiresAt.getTime() - seconds * 1000),
      },
    });
  }
}

/** Requests a code and returns what the SMS said. */
async function send(phone: string, ip?: string): Promise<string> {
  let code = "";
  const result = await requestCode({ phone, ip, message: (value) => (code = value) });
  expect(result).toEqual({ ok: true, waitSeconds: 60 });
  return code;
}

const ask = (phone: string, ip?: string) =>
  requestCode({ phone, ip, message: (code) => code });

const wrong = (code: string) => (code === "000000" ? "111111" : "000000");
const randomIp = () => `test-${randomPhone()}`;

describe("codes", () => {
  it("are six digits, sent by SMS and stored only as a keyed HMAC", async () => {
    const phone = randomPhone();

    await requestCode({ phone, ip: undefined, message: (code) => `Code: ${code}` });

    const line = log.mock.calls[0][0] as string;
    const code = /Code: (\d{6})$/.exec(line)![1];
    expect(line).toBe(`[SMS to ${phone}] Code: ${code}`);
    const [row] = await rows(phone);
    expect(row.codeHash).toBe(
      createHmac("sha256", process.env.AUTH_SECRET!).update(`${phone}:${code}`).digest("hex"),
    );
    expect(Object.values(row)).not.toContain(code);
    expect(row.expiresAt.getTime() - row.createdAt.getTime()).toBe(5 * 60_000);
  });

  it("work once", async () => {
    const phone = randomPhone();
    const code = await send(phone);

    expect(await verifyCode(phone, code)).toMatchObject({ ok: true });
    expect(await verifyCode(phone, code)).toEqual({ ok: false, error: "expired" });
  });

  it("do not work for another number", async () => {
    const [phone, other] = [randomPhone(), randomPhone()];
    const code = await send(phone);
    const otherCode = await send(other);

    if (code !== otherCode) {
      expect(await verifyCode(other, code)).toEqual({ ok: false, error: "wrongCode" });
    }
  });

  it("expire after five minutes", async () => {
    const [early, late] = [randomPhone(), randomPhone()];
    const earlyCode = await send(early);
    const lateCode = await send(late);
    await age(early, 290);
    await age(late, 300);

    expect(await verifyCode(early, earlyCode)).toMatchObject({ ok: true });
    expect(await verifyCode(late, lateCode)).toEqual({ ok: false, error: "expired" });
  });

  it("are replaced by a new one", async () => {
    const phone = randomPhone();
    const first = await send(phone);
    await age(phone, 61);
    let second = await send(phone);
    while (second === first) {
      await age(phone, 61);
      second = await send(phone);
    }

    expect(await verifyCode(phone, first)).toEqual({ ok: false, error: "wrongCode" });
    expect(await verifyCode(phone, second)).toMatchObject({ ok: true });
  });

  it("stop working after five wrong tries", async () => {
    const phone = randomPhone();
    const code = await send(phone);

    for (let attempt = 1; attempt <= 5; attempt++) {
      expect(await verifyCode(phone, wrong(code))).toEqual({
        ok: false,
        error: attempt < 5 ? "wrongCode" : "tooManyAttempts",
      });
    }
    expect(await verifyCode(phone, code)).toEqual({ ok: false, error: "tooManyAttempts" });
    expect((await rows(phone))[0].failedAttempts).toBe(5);
  });

  it("count wrong tries made in parallel", async () => {
    const phone = randomPhone();
    const code = await send(phone);

    const results = await Promise.all(
      Array.from({ length: 20 }, () => verifyCode(phone, wrong(code))),
    );

    expect((await rows(phone))[0].failedAttempts).toBe(5);
    expect(results.filter((r) => !r.ok && r.error === "wrongCode")).toHaveLength(4);
    expect(await verifyCode(phone, code)).toEqual({ ok: false, error: "tooManyAttempts" });
  });

  it("sign in once, creating one user, when used in parallel", async () => {
    const phone = randomPhone();
    const code = await send(phone);

    const results = await Promise.all(Array.from({ length: 10 }, () => verifyCode(phone, code)));

    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await getPrisma().user.count({ where: { phone } })).toBe(1);
  });

  it("sign the same user in the next time", async () => {
    const phone = randomPhone();
    const first = await verifyCode(phone, await send(phone));
    await age(phone, 61);
    const second = await verifyCode(phone, await send(phone));

    expect(second).toEqual(first);
    expect(await getPrisma().user.count({ where: { phone } })).toBe(1);
  });

  it("are refused after a change of AUTH_SECRET", async () => {
    const phone = randomPhone();
    const code = await send(phone);
    vi.stubEnv("AUTH_SECRET", "another-secret-of-at-least-32-characters");

    expect(await verifyCode(phone, code)).toEqual({ ok: false, error: "wrongCode" });
  });

  it.each([
    ["missing", undefined],
    ["empty", ""],
    ["31 characters", "x".repeat(31)],
  ])("fail closed when AUTH_SECRET is %s", async (_name, secret) => {
    const phone = randomPhone();
    vi.stubEnv("AUTH_SECRET", secret);

    await expect(ask(phone)).rejects.toThrow("AUTH_SECRET");
    await expect(verifyCode(phone, "123456")).rejects.toThrow("AUTH_SECRET");
    expect(await rows(phone)).toEqual([]);
    expect(log).not.toHaveBeenCalled();
  });
});

describe("sending codes", () => {
  it.each([undefined, "", "Console", "twilio"])(
    "sends and logs no code when SMS_PROVIDER is %j",
    async (provider) => {
      const phone = randomPhone();
      vi.stubEnv("SMS_PROVIDER", provider);

      expect(await ask(phone)).toMatchObject({ ok: false, error: "smsUnavailable" });
      expect(await rows(phone)).toEqual([]);
      expect(log).not.toHaveBeenCalled();
      expect(printed()).not.toMatch(/\d{6}/);
    },
  );

  it("does not start the wait, or log the code, when sending fails", async () => {
    const phone = randomPhone();
    let code = "";
    log.mockImplementation((line) => {
      throw new Error(`could not send ${line}`);
    });

    const result = await requestCode({ phone, ip: undefined, message: (v) => (code = v) });

    expect(result).toEqual({ ok: false, error: "sendFailed", waitSeconds: 0, hasCode: false });
    expect(errorLog.mock.calls.flat().join(" ")).not.toContain(code);
    expect(await verifyCode(phone, code)).toEqual({ ok: false, error: "expired" });
    log.mockImplementation(() => {});
    await send(phone);
  });

  it("waits 60 seconds before another code for the number", async () => {
    const phone = randomPhone();
    await send(phone);
    await age(phone, 30);

    const result = await ask(phone);

    expect(result).toMatchObject({ ok: false, error: "cooldown", hasCode: true });
    const { waitSeconds } = result as { waitSeconds: number };
    expect(waitSeconds).toBeGreaterThan(20);
    expect(waitSeconds).toBeLessThanOrEqual(30);
    await age(phone, 31);
    await send(phone);
  });

  it("sends one code for parallel requests for a number", async () => {
    const phone = randomPhone();

    const results = await Promise.all(Array.from({ length: 10 }, () => ask(phone)));

    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await rows(phone)).toHaveLength(1);
    expect(log).toHaveBeenCalledTimes(1);
  });

  it("sends at most five codes an hour to a number", async () => {
    const phone = randomPhone();
    for (let i = 0; i < 5; i++) {
      await send(phone);
      await age(phone, 61);
    }

    expect(await ask(phone)).toMatchObject({ ok: false, error: "tooManyCodes" });
    await age(phone, 60 * 60);
    await send(phone);
  });

  it("allows 20 wrong guesses for a number in 24 hours", async () => {
    const phone = randomPhone();
    for (let i = 0; i < 4; i++) {
      const code = await send(phone);
      for (let attempt = 0; attempt < 5; attempt++) await verifyCode(phone, wrong(code));
      await age(phone, 61);
    }

    expect(await ask(phone)).toMatchObject({ ok: false, error: "tooManyGuesses" });
    await age(phone, 2 * 60 * 60); // The hourly limits no longer apply.
    expect(await ask(phone)).toMatchObject({ ok: false, error: "tooManyGuesses" });
    await age(phone, 22 * 60 * 60);
    await send(phone);
  });

  it("refuses even the right code after 20 wrong guesses", async () => {
    const phone = randomPhone();
    await send(phone);
    // 19 earlier wrong guesses, set directly so that the current code has none
    // and only the daily limit can stop the guesses below.
    await getPrisma().signInCode.updateMany({ where: { phone }, data: { failedAttempts: 19 } });
    await age(phone, 61);
    const code = await send(phone);

    const results = await Promise.all(
      Array.from({ length: 10 }, () => verifyCode(phone, wrong(code))),
    );

    const counted = (await rows(phone)).reduce((sum, row) => sum + row.failedAttempts, 0);
    expect(counted).toBe(20);
    expect((await rows(phone))[1].failedAttempts).toBe(1);
    expect(results.filter((r) => !r.ok && r.error === "tooManyGuesses")).toHaveLength(9);
    expect(await verifyCode(phone, code)).toEqual({ ok: false, error: "tooManyGuesses" });
  });

  it("limits one address, also for parallel requests", async () => {
    const ip = randomIp();
    vi.stubEnv("SMS_LIMIT_PER_IP_PER_HOUR", "3");

    const results = await Promise.all(Array.from({ length: 10 }, () => ask(randomPhone(), ip)));

    expect(results.filter((r) => r.ok)).toHaveLength(3);
    expect(results.filter((r) => !r.ok && r.error === "tooManyCodes")).toHaveLength(7);
    await send(randomPhone(), randomIp());
    await send(randomPhone());
  });

  it("allows 20 codes an hour for an address by default", async () => {
    const ip = randomIp();
    vi.stubEnv("SMS_LIMIT_PER_IP_PER_HOUR", undefined);

    for (let i = 0; i < 20; i++) await send(randomPhone(), ip);

    expect(await ask(randomPhone(), ip)).toMatchObject({ ok: false, error: "tooManyCodes" });
  });

  // For the tests of the limit for everyone, which counts the codes of the other
  // tests too. All codes are written by this file, so it can start from none. The
  // clock is stopped so that the hour does not move during a test.
  const noCodesYet = async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    await getPrisma().signInCode.deleteMany();
  };

  it("limits everyone together, also for parallel requests", async () => {
    await noCodesYet();
    vi.stubEnv("SMS_LIMIT_GLOBAL_PER_HOUR", "3");

    const results = await Promise.all(Array.from({ length: 10 }, () => ask(randomPhone())));

    expect(results.filter((r) => r.ok)).toHaveLength(3);
    expect(warnLog).toHaveBeenCalledWith("The hourly limit for all SMS codes is reached.");
  });

  it("limits everyone to 100 codes an hour by default", async () => {
    await noCodesYet();
    vi.stubEnv("SMS_LIMIT_GLOBAL_PER_HOUR", undefined);
    const now = new Date();
    await getPrisma().signInCode.createMany({
      data: Array.from({ length: 99 }, () => ({
        phone: randomPhone(),
        codeHash: "00",
        createdAt: now,
        expiresAt: now,
      })),
    });

    await send(randomPhone()); // The 100th.
    expect(await ask(randomPhone())).toMatchObject({ ok: false, error: "tooManyCodes" });
    expect(await getPrisma().signInCode.count()).toBe(100);
  });

  it("removes day-old codes and expired sessions", async () => {
    const [old, phone] = [randomPhone(), randomPhone()];
    await send(old);
    await age(old, 25 * 60 * 60);
    const user = await getPrisma().user.create({ data: { phone } });
    await getPrisma().session.create({
      data: { tokenHash: `test-${phone}`, userId: user.id, expiresAt: new Date(Date.now() - 1000) },
    });

    await send(phone);

    expect(await rows(old)).toEqual([]);
    expect(await getPrisma().session.count({ where: { userId: user.id } })).toBe(0);
  });
});

describe("sign-in action", () => {
  async function submit(fields: Record<string, string>) {
    const data = new FormData();
    const all = { intent: "send", step: "phone", country: "SA", ...fields };
    for (const [name, value] of Object.entries(all)) data.set(name, value);
    return signInAction({} as SignInState, data);
  }

  const sentCode = () => /(\d{6})$/.exec(String(log.mock.calls.at(-1)![0]))![1];
  const arabic = (digits: string) => digits.replace(/\d/g, (d) => "٠١٢٣٤٥٦٧٨٩"[Number(d)]);

  it("accepts Arabic-Indic digits and returns to the wanted page", async () => {
    const phone = randomPhone();
    const local = `0${phone.slice(4)}`;

    const sent = await submit({ phone: arabic(local) });
    expect(sent).toMatchObject({ step: "code", phone, sent: true, waitSeconds: 60 });

    const code = sentCode();
    await expect(
      submit({
        intent: "verify",
        step: "code",
        phone,
        code: ` ${arabic(code.slice(0, 3))} ${arabic(code.slice(3))} `,
        next: "/inbox",
      }),
    ).rejects.toMatchObject({ digest: expect.stringContaining(";/inbox;") });
    expect(request.jar.get("session")!.value).toMatch(/^[\w-]{43}$/);
  });

  it("does not redirect to another site", async () => {
    const phone = randomPhone();
    await submit({ phone });

    await expect(
      submit({ intent: "verify", step: "code", phone, code: sentCode(), next: "//evil.com" }),
    ).rejects.toMatchObject({ digest: expect.stringContaining(";/;") });
  });

  it("rejects an invalid number without writing or sending anything", async () => {
    const before = log.mock.calls.length;

    const state = await submit({ phone: "0112345678" });

    expect(state).toMatchObject({ step: "phone", error: "invalidPhone" });
    expect(log.mock.calls.length).toBe(before);
  });

  it.each(["", "12345", "1234567", "12345a", "-12345"])(
    "rejects the code %j without counting a try",
    async (code) => {
      const phone = randomPhone();
      await submit({ phone });

      const state = await submit({ intent: "verify", step: "code", phone, code });

      expect(state).toMatchObject({ step: "code", error: "invalidCode" });
      expect((await rows(phone))[0].failedAttempts).toBe(0);
      expect(request.jar.has("session")).toBe(false);
    },
  );

  it("answers the same whether or not the number has an account", async () => {
    const [known, unknown] = [randomPhone(), randomPhone()];
    await getPrisma().user.create({ data: { phone: known } });
    const answer = async (fields: Record<string, string>) => {
      const state: Partial<SignInState> = await submit(fields);
      delete state.id;
      delete state.phone;
      return state;
    };

    expect(await answer({ phone: known })).toEqual(await answer({ phone: unknown }));
    expect(await answer({ phone: known })).toEqual(await answer({ phone: unknown }));
    const guess = { intent: "verify", step: "code", code: "abc" };
    expect(await answer({ ...guess, phone: known })).toEqual(
      await answer({ ...guess, phone: unknown }),
    );
    expect(await getPrisma().user.count({ where: { phone: unknown } })).toBe(0);
  });

  it("ignores X-Forwarded-For unless a proxy is trusted", async () => {
    vi.stubEnv("TRUSTED_PROXY_HOPS", undefined);
    vi.stubEnv("SMS_LIMIT_PER_IP_PER_HOUR", "1");
    request.headers.set("x-forwarded-for", "198.51.100.7");

    for (let i = 0; i < 2; i++) {
      const phone = randomPhone();
      expect(await submit({ phone })).toMatchObject({ sent: true });
      expect((await rows(phone))[0].ip).toBeNull();
    }
  });

  it("is not fooled by made-up X-Forwarded-For entries", async () => {
    vi.stubEnv("TRUSTED_PROXY_HOPS", "1");
    vi.stubEnv("SMS_LIMIT_PER_IP_PER_HOUR", "2");
    const real = `2001:db8:${randomPhone().slice(-4)}:${randomPhone().slice(-4)}::9`;

    const answers: SignInState[] = [];
    for (let i = 0; i < 4; i++) {
      request.headers.set("x-forwarded-for", `10.${i}.${i}.${i}, ${real}`);
      answers.push(await submit({ phone: randomPhone() }));
    }

    expect(answers.map((a) => a.error)).toEqual([
      undefined,
      undefined,
      "tooManyCodes",
      "tooManyCodes",
    ]);
  });

  it.each([
    ["AUTH_SECRET", "unavailable"],
    ["SMS_PROVIDER", "smsUnavailable"],
  ])("shows an error and logs no code without %s", async (name, error) => {
    const phone = randomPhone();
    vi.stubEnv(name, undefined);

    expect(await submit({ phone })).toMatchObject({ step: "phone", error });
    expect(log).not.toHaveBeenCalled();
    expect(await rows(phone)).toEqual([]);
  });

  it("goes back to the number to change it", async () => {
    const phone = randomPhone();

    expect(await submit({ intent: "change", step: "code", phone })).toMatchObject({
      step: "phone",
      phone,
      waitSeconds: 0,
    });
  });
});

describe("sign-in modes", () => {
  const initial: SignInState = { id: 0, step: "code", country: "SA", phone: "", waitSeconds: 0 };

  const submit = (intent: string, phone: string, code = "") => {
    const data = new FormData();
    for (const [name, value] of Object.entries({
      intent,
      phone,
      code,
      step: "code",
      country: "SA",
      next: "/",
    })) {
      data.set(name, value);
    }
    return signInAction(initial, data);
  };

  it.each(["firebase", " firebase ", "firebse", "Code"])(
    "neither send nor accept own codes with SIGN_IN_MODE %j",
    async (mode) => {
      const phone = randomPhone();
      const code = await send(phone);
      const before = await rows(phone);
      const other = randomPhone();
      log.mockClear();
      vi.stubEnv("SIGN_IN_MODE", mode);

      for (const intent of ["send", "resend", ""]) {
        expect(await submit(intent, other)).toMatchObject({ step: "phone", error: "unavailable" });
      }
      expect(await submit("verify", phone, code)).toMatchObject({
        step: "phone",
        error: "unavailable",
      });
      expect((await submit("change", phone)).error).toBeUndefined();

      expect(log).not.toHaveBeenCalled(); // The console provider sent nothing.
      expect(await rows(other)).toEqual([]);
      expect(await rows(phone)).toEqual(before); // Not used, no attempt counted.
      expect(request.jar.size).toBe(0);
      expect(await getPrisma().user.count({ where: { phone } })).toBe(0);
      expect(printed()).not.toContain(phone.slice(1));
      expect(printed()).not.toContain(code);
    },
  );

  it.each([undefined, "", "code"])("send and accept own codes with %j", async (mode) => {
    vi.stubEnv("SIGN_IN_MODE", mode);
    const phone = randomPhone();

    expect(await submit("send", phone)).toMatchObject({ step: "code", sent: true });
    const code = /: (\d{6})$/.exec(log.mock.calls[0][0] as string)![1];
    await expect(submit("verify", phone, code)).rejects.toThrow("NEXT_REDIRECT");

    expect(request.jar.get("session")).toBeDefined();
  });
});
