// The parts of the browser's Firebase module and of its settings that need no
// browser.
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

import { firebaseWebConfig } from "@/auth/config";
import { errorKey, parseSaudiMobile } from "@/auth/firebase-browser";
import { ar } from "@/i18n/messages/ar";
import { en } from "@/i18n/messages/en";

let warn: MockInstance;
let error: MockInstance;

beforeEach(() => {
  vi.stubGlobal("navigator", { onLine: true });
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  error = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("errorKey", () => {
  it.each([
    ["auth/invalid-phone-number", "invalidPhone"],
    ["auth/missing-phone-number", "invalidPhone"],
    ["auth/invalid-verification-code", "wrongCode"],
    ["auth/missing-verification-code", "wrongCode"],
    ["auth/code-expired", "expired"],
    ["auth/invalid-verification-id", "expired"],
    ["auth/missing-verification-id", "expired"],
    ["auth/too-many-requests", "tooManyTries"],
    ["auth/quota-exceeded", "quota"],
    ["auth/network-request-failed", "offline"],
    ["auth/timeout", "offline"],
    ["auth/captcha-check-failed", "robotCheck"],
    ["auth/invalid-app-credential", "robotCheck"],
    ["auth/missing-app-credential", "robotCheck"],
    ["auth/invalid-recaptcha-token", "robotCheck"],
    ["auth/missing-recaptcha-token", "robotCheck"],
    ["auth/user-disabled", "numberNotAllowed"],
    ["auth/operation-not-allowed", "unavailable"],
    ["auth/unauthorized-domain", "unavailable"],
    ["auth/invalid-api-key", "unavailable"],
    ["something else", "unavailable"],
  ] as const)("reads %s as %s, which has a text in both languages", (code, key) => {
    expect(errorKey({ code })).toBe(key);
    expect(en.signIn.errors[key]).toBeTruthy();
    expect(ar.signIn.errors[key]).toBeTruthy();
  });

  it.each([undefined, null, "text", 5, {}, { code: 7 }, new Error("SECRET +966501234567")])(
    "reads %s as unavailable",
    (thrown) => {
      expect(errorKey(thrown)).toBe("unavailable");
      expect(warn).toHaveBeenCalledWith("Firebase sign-in failed:", "no code");
    },
  );

  it("says offline whenever the browser is", () => {
    vi.stubGlobal("navigator", { onLine: false });
    expect(errorKey({ code: "auth/quota-exceeded" })).toBe("offline");
    expect(errorKey(undefined)).toBe("offline");
  });

  it("logs the code only", () => {
    errorKey({
      code: "auth/quota-exceeded",
      message: "+966501234567",
      customData: { phoneNumber: "+966501234567" },
    });
    expect(warn.mock.calls).toEqual([["Firebase sign-in failed:", "auth/quota-exceeded"]]);
  });
});

describe("parseSaudiMobile", () => {
  it.each([
    "0501234567",
    "501234567",
    "+966501234567",
    "00966501234567",
    "966501234567",
    "050 123 4567",
    "050-123-4567",
    "  0501234567  ",
    "٠٥٠١٢٣٤٥٦٧",
    "۰۵۰۱۲۳۴۵۶۷",
    "+٩٦٦٥٠١٢٣٤٥٦٧",
    "\u200f0501234567\u200e",
  ])("reads %j", (input) => {
    expect(parseSaudiMobile(input)).toBe("+966501234567");
  });

  it.each([
    "",
    "   ",
    "0",
    "12345",
    "050123456",
    "05012345678",
    "0112345678",
    "+971501234567",
    "+14155552671",
    "+201001234567",
    "abc",
    "call 0501234567",
    "0501234567 ext. 2",
    "5".repeat(1000),
  ])("refuses %j", (input) => {
    expect(parseSaudiMobile(input)).toBeNull();
  });
});

describe("firebaseWebConfig", () => {
  const settings = (projectId: string | undefined, apiKey: string | undefined) => {
    vi.stubEnv("FIREBASE_PROJECT_ID", projectId);
    vi.stubEnv("FIREBASE_API_KEY", apiKey);
  };

  it("gives what the browser needs, without spaces around it", () => {
    settings("  demo-grocery\n", " AIza_Key-123 ");
    expect(firebaseWebConfig()).toEqual({
      apiKey: "AIza_Key-123",
      authDomain: "demo-grocery.firebaseapp.com",
      projectId: "demo-grocery",
    });
    expect(error).not.toHaveBeenCalled();
  });

  it.each([undefined, "", "  ", "two words", 'quoted"key', "a.b", "<script>"])(
    "is null with the API key %j, and names the setting",
    (apiKey) => {
      settings("demo-grocery", apiKey);
      expect(firebaseWebConfig()).toBeNull();
      expect(error).toHaveBeenCalledWith(expect.stringContaining("FIREBASE_API_KEY"));
    },
  );

  it.each([undefined, "", "Demo", "a b", "a.b"])(
    "is null with the project ID %j, and names the setting",
    (projectId) => {
      settings(projectId, "key");
      expect(firebaseWebConfig()).toBeNull();
      expect(error).toHaveBeenCalledWith(expect.stringContaining("FIREBASE_PROJECT_ID"));
    },
  );

  it("does not print a bad value", () => {
    settings("demo-grocery", "not a key SECRET");
    firebaseWebConfig();
    expect(JSON.stringify(error.mock.calls)).not.toContain("SECRET");
  });
});
