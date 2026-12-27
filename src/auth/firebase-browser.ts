// For the browser, in Firebase mode: asks Firebase to send and check the SMS
// code. Import it only dynamically: it brings the Firebase SDK and the phone
// number rules with it.
import { getApps, initializeApp } from "firebase/app";
import {
  initializeAuth,
  inMemoryPersistence,
  RecaptchaVerifier,
  signInWithPhoneNumber,
  signOut,
  type Auth,
} from "firebase/auth";

import type { Messages } from "@/i18n/messages";
import type { Locale } from "@/i18n/locales";

import type { FirebaseWebConfig } from "./config";
import { parseMobile } from "./phone";

/** The number in E.164 form, or null if it is not a Saudi mobile number. */
export function parseSaudiMobile(input: string): string | null {
  const phone = parseMobile(input, "SA");
  return phone?.startsWith("+966") ? phone : null;
}

type ErrorKey = keyof Messages["signIn"]["errors"];

// Any code that is not here, such as a wrong setting, is "unavailable".
const ERRORS: Record<string, ErrorKey> = {
  "auth/invalid-phone-number": "invalidPhone",
  "auth/missing-phone-number": "invalidPhone",
  "auth/invalid-verification-code": "wrongCode",
  "auth/missing-verification-code": "wrongCode",
  "auth/code-expired": "expired",
  "auth/invalid-verification-id": "expired",
  "auth/missing-verification-id": "expired",
  "auth/too-many-requests": "tooManyTries",
  "auth/quota-exceeded": "quota",
  "auth/network-request-failed": "offline",
  "auth/timeout": "offline",
  "auth/captcha-check-failed": "robotCheck",
  "auth/invalid-app-credential": "robotCheck",
  "auth/missing-app-credential": "robotCheck",
  "auth/invalid-recaptcha-token": "robotCheck",
  "auth/missing-recaptcha-token": "robotCheck",
  "auth/user-disabled": "numberNotAllowed",
};

/** The message for a failure. Only its code is logged: no number or token. */
export function errorKey(error: unknown): ErrorKey {
  const code = (error as { code?: unknown } | null)?.code;
  console.warn("Firebase sign-in failed:", typeof code === "string" ? code : "no code");
  if (!navigator.onLine) return "offline";
  return (typeof code === "string" && ERRORS[code]) || "unavailable";
}

let auth: Auth | undefined;

function getFirebaseAuth(config: FirebaseWebConfig) {
  // In memory only, so that nothing of the sign-in stays on a shared phone.
  auth ??= initializeAuth(getApps()[0] ?? initializeApp(config), {
    persistence: inMemoryPersistence,
  });
  return auth;
}

const robotCheckFailed = { code: "auth/captcha-check-failed" };

/**
 * Has Firebase send an SMS code, after an invisible reCAPTCHA made in
 * `container`. Returns what checks the code and gives the ID token. `signal`
 * gives up: a closed reCAPTCHA puzzle would otherwise never answer. `onSending`
 * is called when the robot check is passed, just before the SMS is asked for.
 */
export async function sendSmsCode(
  config: FirebaseWebConfig,
  { phone, locale, container, signal, onSending }: {
    phone: string;
    locale: Locale;
    container: HTMLElement;
    signal: AbortSignal;
    onSending: () => void;
  },
) {
  if (signal.aborted) throw signal.reason;
  const auth = getFirebaseAuth(config);
  auth.languageCode = locale;

  let fail: (reason: unknown) => void = () => {};
  const failed = new Promise<never>((_, reject) => (fail = reject));
  signal.addEventListener("abort", () => fail(signal.reason));

  // A new one each time, so that nothing is left of an earlier try.
  const box = container.appendChild(document.createElement("div"));
  let verifier: RecaptchaVerifier | undefined;
  let rendering: Promise<number> | undefined;
  let widget: number | undefined;
  let givenUp = false;
  // Also closes a puzzle that is still open.
  const reset = (id: number) =>
    (window as { grecaptcha?: { reset(id: number): void } }).grecaptcha?.reset(id);
  try {
    verifier = new RecaptchaVerifier(auth, box, {
      size: "invisible",
      "error-callback": () => fail(robotCheckFailed),
    });
    const verify = verifier.verify.bind(verifier);
    verifier.verify = async () => {
      const token = await verify();
      // A check that is passed after giving up must not send an SMS.
      if (signal.aborted) throw signal.reason;
      if (givenUp) throw robotCheckFailed;
      onSending();
      return token;
    };
    try {
      rendering = verifier.render();
      widget = await Promise.race([rendering, failed]);
    } catch (error) {
      // What the SDK says when Google's script does not load.
      const { code } = error as { code?: unknown };
      throw code === "auth/internal-error" ? robotCheckFailed : error;
    }
    const confirmation = await Promise.race([
      signInWithPhoneNumber(auth, phone, verifier),
      failed,
    ]);

    return async (code: string) => {
      try {
        const { user } = await confirmation.confirm(code);
        return await user.getIdToken();
      } finally {
        // Our own session is all that is needed from here on.
        await signOut(auth);
      }
    };
  } finally {
    givenUp = true;
    if (widget !== undefined) reset(widget);
    // Given up while it was loading: reset it once it is there.
    else rendering?.then(reset).catch(() => {});
    verifier?.clear();
    box.remove();
  }
}
