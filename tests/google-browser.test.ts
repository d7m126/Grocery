// The browser side of sign-in with Google, with the Firebase SDK replaced.
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

import { googleErrorKey, prepareGoogle } from "@/auth/firebase-browser";
import { ar } from "@/i18n/messages/ar";
import { en } from "@/i18n/messages/en";

const sdk = vi.hoisted(() => {
  const calls: string[] = [];
  const auth = {
    languageCode: "",
    authStateReady: async () => void calls.push("ready"),
  };
  const state = {
    calls,
    auth,
    options: undefined as Record<string, unknown> | undefined,
    parameters: undefined as unknown,
    popup: undefined as unknown as () => Promise<unknown>,
  };
  return state;
});

vi.mock("firebase/app", () => ({ getApps: () => [], initializeApp: () => ({}) }));
vi.mock("firebase/auth", () => ({
  browserPopupRedirectResolver: "popup-resolver",
  inMemoryPersistence: "memory",
  GoogleAuthProvider: class {
    setCustomParameters(parameters: unknown) {
      sdk.parameters = parameters;
    }
  },
  initializeAuth: (_app: unknown, options: Record<string, unknown>) => {
    sdk.options = options;
    return sdk.auth;
  },
  RecaptchaVerifier: class {},
  signInWithPhoneNumber: vi.fn(),
  signInWithPopup: () => {
    sdk.calls.push("popup");
    return sdk.popup();
  },
  signOut: async () => void sdk.calls.push("signOut"),
}));

const config = { apiKey: "key", authDomain: "demo.firebaseapp.com", projectId: "demo" };
let warn: MockInstance;

beforeEach(() => {
  sdk.calls.length = 0;
  vi.stubGlobal("navigator", { onLine: true });
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("prepareGoogle", () => {
  it("keeps the sign-in in memory, asks which account and opens the window at once", async () => {
    let settle!: (value: unknown) => void;
    sdk.popup = () => new Promise((resolve) => (settle = resolve));
    const signIn = await prepareGoogle(config);
    expect(sdk.options).toEqual({ persistence: "memory", popupRedirectResolver: "popup-resolver" });
    expect(sdk.parameters).toEqual({ prompt: "select_account" });
    expect(sdk.calls).toEqual(["ready"]);

    const token = signIn("ar");
    // In the same task as the call, or Safari would block the window.
    expect(sdk.calls).toEqual(["ready", "popup"]);
    expect(sdk.auth.languageCode).toBe("ar");

    settle({ user: { getIdToken: async () => "the-token" } });
    expect(await token).toBe("the-token");
    expect(sdk.calls).toEqual(["ready", "popup", "signOut"]);
  });

  it("signs out of Firebase even if no token can be had", async () => {
    sdk.popup = async () => ({
      user: {
        getIdToken: async () => {
          throw new Error("no token");
        },
      },
    });
    const signIn = await prepareGoogle(config);

    await expect(signIn("en")).rejects.toThrow("no token");
    expect(sdk.calls.at(-1)).toBe("signOut");
  });
});

describe("googleErrorKey", () => {
  it.each(["auth/popup-closed-by-user", "auth/cancelled-popup-request", "auth/user-cancelled"])(
    "has no message for %s, also offline",
    (code) => {
      expect(googleErrorKey({ code })).toBeUndefined();
      vi.stubGlobal("navigator", { onLine: false });
      expect(googleErrorKey({ code })).toBeUndefined();
    },
  );

  it.each([
    ["auth/popup-blocked", "popupBlocked"],
    ["auth/network-request-failed", "offline"],
    ["auth/timeout", "offline"],
    ["auth/too-many-requests", "tooManyTries"],
    ["auth/user-disabled", "accountDisabled"],
    ["auth/operation-not-allowed", "unavailable"],
    ["auth/unauthorized-domain", "unavailable"],
    ["auth/internal-error", "unavailable"],
    ["something", "unavailable"],
  ] as const)("reads %s as %s, which has a text in both languages", (code, key) => {
    expect(googleErrorKey({ code })).toBe(key);
    expect(en.signIn.errors[key]).toBeTruthy();
    expect(ar.signIn.errors[key]).toBeTruthy();
    expect(ar.signIn.errors[key]).not.toBe(en.signIn.errors[key]);
  });

  it("has texts in both languages for what the server answers", () => {
    for (const key of ["emailTaken", "tryAgain"] as const) {
      expect(en.signIn.errors[key]).toBeTruthy();
      expect(ar.signIn.errors[key]).toBeTruthy();
    }
  });

  it("says offline for other failures without a connection", () => {
    vi.stubGlobal("navigator", { onLine: false });
    expect(googleErrorKey(new Error("x"))).toBe("offline");
  });

  it("logs the code only", () => {
    googleErrorKey({
      code: "auth/popup-blocked",
      message: "SECRET@example.com",
      customData: { email: "SECRET@example.com", _tokenResponse: "eyJ" },
    });
    expect(warn.mock.calls).toEqual([["Firebase sign-in failed:", "auth/popup-blocked"]]);
  });
});
