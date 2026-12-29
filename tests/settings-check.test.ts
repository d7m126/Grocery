// What the server log says at start-up about its settings.
import { format } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

import { register } from "@/instrumentation";
import { checkSettings } from "@/lib/settings-check";

const SECRET = "SECRETVALUE";
const GOOD_DATABASE = `postgresql://user:${SECRET}@db.invalid:5432/grocery?sslmode=verify-full`;
const GOOD_AUTH = `${SECRET}-0123456789012345678901234567890`;

let warn: MockInstance;
let error: MockInstance;
let log: MockInstance;

/** Only these are set; every other setting is unset. */
function settings(values: Record<string, string | undefined>) {
  for (const name of [
    "DATABASE_URL",
    "DATABASE_TLS_NAME",
    "DATABASE_POOL_MAX",
    "TRUSTED_PROXY_HOPS",
    "SIGN_IN_MODE",
    "FIREBASE_PROJECT_ID",
    "FIREBASE_API_KEY",
    "AUTH_SECRET",
    "SMS_PROVIDER",
    "SMS_LIMIT_PER_IP_PER_HOUR",
    "SMS_LIMIT_GLOBAL_PER_HOUR",
  ]) {
    vi.stubEnv(name, values[name]);
  }
}

const firebase = {
  DATABASE_URL: GOOD_DATABASE,
  SIGN_IN_MODE: "firebase",
  FIREBASE_PROJECT_ID: "demo-grocery",
  FIREBASE_API_KEY: "AIza_Key-123",
};
// Our own codes have no SMS service yet, so "console" is the only one that sends.
const code = { DATABASE_URL: GOOD_DATABASE, AUTH_SECRET: GOOD_AUTH, SMS_PROVIDER: "console" };

const said = () =>
  [warn, error, log].flatMap((spy) => spy.mock.calls.map((args) => format(...args)));

function run(values: Record<string, string | undefined>) {
  settings(values);
  expect(() => checkSettings()).not.toThrow();
  const lines = said().join("\n");
  expect(lines, "no value may be printed").not.toContain(SECRET);
  return lines;
}

beforeEach(() => {
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  error = vi.spyOn(console, "error").mockImplementation(() => {});
  log = vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("checkSettings", () => {
  it("says nothing when all is right in firebase mode, without code settings", () => {
    run(firebase);
    expect(said()).toEqual([]);
  });

  it("in code mode warns about the console SMS provider and nothing else", () => {
    run(code);
    expect(said()).toHaveLength(1);
    expect(warn.mock.calls[0][0]).toContain("SMS_PROVIDER=console");
    expect(warn.mock.calls[0][0]).toContain("sign in as anyone");
  });

  const open = { DATABASE_URL: GOOD_DATABASE, SIGN_IN_MODE: "open" };

  it("in open mode warns once, and asks for no SMS, Firebase or AUTH_SECRET setting", () => {
    run(open);
    expect(said()).toHaveLength(1);
    expect(warn.mock.calls[0][0]).toContain("SIGN_IN_MODE=open");
    expect(warn.mock.calls[0][0]).toContain("sign in as anyone");
    expect(warn.mock.calls[0][0]).not.toMatch(/AUTH_SECRET|SMS_|FIREBASE_/);
  });

  it("in open mode says nothing about, and prints no value of, wrong code or Firebase settings", () => {
    run({
      ...open,
      AUTH_SECRET: SECRET,
      SMS_PROVIDER: SECRET,
      SMS_LIMIT_PER_IP_PER_HOUR: SECRET,
      SMS_LIMIT_GLOBAL_PER_HOUR: SECRET,
      FIREBASE_PROJECT_ID: `${SECRET} x`,
      FIREBASE_API_KEY: `${SECRET} y`,
    });
    expect(said()).toHaveLength(1);
  });

  it("in open mode still checks the database settings", () => {
    const lines = run({ SIGN_IN_MODE: "open" });
    expect(lines).toContain("DATABASE_URL is not set");
    expect(lines).toContain("SIGN_IN_MODE=open");
  });

  it("warns about open mode at the start of a production server", async () => {
    settings(open);
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    await register();
    expect(said().join("\n")).toContain("SIGN_IN_MODE=open");
    expect(said().join("\n")).not.toContain(SECRET);
  });

  it.each([
    ["DATABASE_URL", undefined],
    ["DATABASE_URL", ""],
    ["DATABASE_URL", SECRET],
    ["DATABASE_URL", `mysql://u:${SECRET}@h/db`],
    ["DATABASE_URL", `postgresql://u:${SECRET}@h:notaport/db`],
    ["DATABASE_URL", `postgresql://u:${SECRET}@h/db?sslmode=no-verify`],
    ["DATABASE_POOL_MAX", "0"],
    ["DATABASE_POOL_MAX", SECRET],
    ["DATABASE_POOL_MAX", "-1"],
    ["DATABASE_POOL_MAX", "1.5"],
    ["TRUSTED_PROXY_HOPS", SECRET],
    ["DATABASE_TLS_NAME", `${SECRET}:5432`],
    ["DATABASE_TLS_NAME", "10.11.12.13"],
    ["SIGN_IN_MODE", SECRET],
  ])("names %s when it is %j, in both modes", (name, value) => {
    for (const base of [firebase, code]) {
      vi.mocked(console.warn).mockClear();
      vi.mocked(console.error).mockClear();
      expect(run({ ...base, [name]: value })).toContain(name);
    }
  });

  it("says only that DATABASE_TLS_NAME is not a host name, without its value", () => {
    run({ ...firebase, DATABASE_TLS_NAME: "10.11.12.13" });
    expect(said()).toEqual(["DATABASE_TLS_NAME is not a host name. See README.md."]);
  });

  it("says nothing about a good DATABASE_TLS_NAME", () => {
    run({ ...firebase, DATABASE_TLS_NAME: "db.tarout.app" });
    expect(said()).toEqual([]);
  });

  it("accepts postgres:// too", () => {
    run({ ...firebase, DATABASE_URL: "postgres://u:p@localhost/db" });
    expect(said()).toEqual([]);
  });

  const address = (query: string) => `postgresql://u:${SECRET}@h/db${query}`;
  const NOT_ENCRYPTED =
    "DATABASE_URL has sslmode=disable: the connection to the database is not encrypted. See README.md.";
  const notChecked = (mode: string) =>
    `DATABASE_URL has sslmode=${mode}, with which the database's certificate is not checked. See README.md.`;

  it.each([
    ["?sslmode=disable", NOT_ENCRYPTED],
    ["?sslmode=no-verify", notChecked("no-verify")],
    ["?schema=public&sslmode=no-verify&sslrootcert=/ca.pem", notChecked("no-verify")],
    ["?uselibpqcompat=true&sslmode=require", notChecked("require")],
    ["?sslmode=prefer&uselibpqcompat=true", notChecked("prefer")],
    ["?uselibpqcompat=true&sslmode=require&sslrootcert=", notChecked("require")],
  ])("warns about %s, and about nothing else", (query, warning) => {
    run({ ...firebase, DATABASE_URL: address(query) });
    expect(said()).toEqual([warning]);
  });

  it.each([
    "",
    "?schema=public",
    "?sslmode=verify-full&sslaccept=strict",
    "?sslmode=verify-ca",
    "?sslmode=require",
    "?sslmode=prefer",
    "?uselibpqcompat=false&sslmode=require",
    "?uselibpqcompat=true",
    "?uselibpqcompat=true&sslmode=verify-full",
    "?uselibpqcompat=true&sslmode=require&sslrootcert=/ca.pem",
    "?uselibpqcompat=true&sslmode=prefer&sslrootcert=/ca.pem",
  ])("says nothing about the database address ending in %j", (query) => {
    run({ ...firebase, DATABASE_URL: address(query) });
    expect(said()).toEqual([]);
  });

  it.each([
    `postgresql://u:${SECRET}@/db?host=/var/run/postgresql`,
    "postgres://u@/db?host=/tmp&port=54329",
    "postgresql:///db?host=/tmp",
  ])("accepts a socket address (%#)", (value) => {
    run({ ...firebase, DATABASE_URL: value });
    expect(said()).toEqual([]);
  });

  it("still reads sslmode in a socket address", () => {
    run({ ...firebase, DATABASE_URL: `postgresql://u:${SECRET}@/db?host=/tmp&sslmode=disable` });
    expect(said()).toEqual([NOT_ENCRYPTED]);
  });

  describe("sslmode warnings and DATABASE_TLS_NAME", () => {
    const only = (warning: string) =>
      warning.replace(
        " See README.md.",
        " This applies only to the migration command, as DATABASE_TLS_NAME is set. See README.md.",
      );
    const UNCHECKED = [
      ["?sslmode=disable", NOT_ENCRYPTED],
      ["?sslmode=no-verify", notChecked("no-verify")],
      ["?uselibpqcompat=true&sslmode=require", notChecked("require")],
    ];

    it.each(UNCHECKED)("says with a name that %s is for migrations only", (query, warning) => {
      run({ ...firebase, DATABASE_URL: address(query), DATABASE_TLS_NAME: "db.tarout.app" });
      expect(said()).toEqual([only(warning)]);
    });

    it.each([undefined, "", "   "])("does not say so when the name is %j", (name) => {
      for (const [query, warning] of UNCHECKED) {
        vi.mocked(console.warn).mockClear();
        run({ ...firebase, DATABASE_URL: address(query), DATABASE_TLS_NAME: name });
        expect(said()).toEqual([warning]);
      }
    });

    it.each(UNCHECKED)("does not say so of %s when the name is malformed", (query, warning) => {
      run({ ...firebase, DATABASE_URL: address(query), DATABASE_TLS_NAME: `${SECRET}:5432` });
      expect(error.mock.calls).toEqual([["DATABASE_TLS_NAME is not a host name. See README.md."]]);
      expect(warn.mock.calls).toEqual([[warning]]);
    });

    it("adds no warning about a checked address", () => {
      run({ ...firebase, DATABASE_TLS_NAME: "db.tarout.app" });
      expect(said()).toEqual([]);
    });
  });

  it("names both Firebase settings when both are wrong", () => {
    run({ ...firebase, FIREBASE_PROJECT_ID: `${SECRET} x`, FIREBASE_API_KEY: `${SECRET} y` });
    expect(said()).toEqual([
      "FIREBASE_PROJECT_ID is not set or is not a project ID. See README.md.",
      "FIREBASE_API_KEY is not set or is not an API key. See README.md.",
    ]);
  });

  it.each([
    ["FIREBASE_PROJECT_ID", undefined],
    ["FIREBASE_PROJECT_ID", `${SECRET} x`],
    ["FIREBASE_API_KEY", undefined],
    ["FIREBASE_API_KEY", `${SECRET} x`],
  ])("in firebase mode names %s when it is %j", (name, value) => {
    expect(run({ ...firebase, [name]: value })).toContain(name);
  });

  it.each([
    ["AUTH_SECRET", undefined],
    ["AUTH_SECRET", SECRET],
    ["SMS_PROVIDER", undefined],
    ["SMS_PROVIDER", SECRET],
    ["SMS_LIMIT_PER_IP_PER_HOUR", SECRET],
    ["SMS_LIMIT_GLOBAL_PER_HOUR", SECRET],
  ])("in code mode names %s when it is %j", (name, value) => {
    expect(run({ ...code, [name]: value })).toContain(name);
  });

  it("in code mode names everything that is missing at once", () => {
    const lines = run({});
    for (const name of ["DATABASE_URL", "AUTH_SECRET", "SMS_PROVIDER"]) {
      expect(lines).toContain(name);
    }
  });

  it("in firebase mode names everything that is missing at once", () => {
    const lines = run({ SIGN_IN_MODE: "firebase" });
    expect(lines).toContain("DATABASE_URL");
    expect(lines).toContain("FIREBASE_PROJECT_ID");
    expect(lines).toContain("FIREBASE_API_KEY");
  });
});

describe("register (start of the server)", () => {
  it("checks the settings on a production Node.js server", async () => {
    settings({});
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    await expect(register()).resolves.toBeUndefined();
    expect(said().join("\n")).toContain("DATABASE_URL is not set");
  });

  it.each([
    ["development", "nodejs"],
    ["test", "nodejs"],
    ["production", "edge"],
  ])("says nothing with NODE_ENV=%s on %s", async (env, runtime) => {
    settings({});
    vi.stubEnv("NODE_ENV", env);
    vi.stubEnv("NEXT_RUNTIME", runtime);
    await register();
    expect(said()).toEqual([]);
  });
});
