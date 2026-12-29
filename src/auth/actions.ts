"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { getMessages } from "@/i18n/server";

import { clientIp } from "./client-ip";
import {
  CODE_LENGTH,
  openUserForPhone,
  requestCode,
  userForPhone,
  verifyCode,
} from "./codes";
import { signInMode, trustedProxyHops } from "./config";
import { toAsciiDigits } from "./digits";
import { verifyFirebaseToken } from "./firebase";
import { parseMobile, toCountry } from "./phone";
import { safeReturnPath } from "./return-path";
import { endSession, keepNewestSessions, startSession } from "./session";
import type { FirebaseSignInResult, SignInState } from "./sign-in-state";

// In open mode anyone can sign in again and again; the database is small.
const MAX_OPEN_SESSIONS_PER_USER = 20;

const text = (formData: FormData, name: string) => {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
};

/** Every button of the sign-in page. The previous state is not trusted. */
export async function signInAction(
  _previous: SignInState,
  formData: FormData,
): Promise<SignInState> {
  const intent = text(formData, "intent");
  const step = text(formData, "step") === "code" ? "code" : "phone";
  const country = toCountry(formData.get("country"));
  const input = text(formData, "phone").slice(0, 40);
  const state: SignInState = { id: Date.now(), step, country, phone: input, waitSeconds: 0 };

  if (intent === "change") return { ...state, step: "phone" };

  // In the other modes no code of our own is sent or accepted.
  if (signInMode() !== "code") {
    console.error("Own sign-in codes are off: SIGN_IN_MODE is not code.");
    return { ...state, step: "phone", error: "unavailable" };
  }

  const phone = parseMobile(input, country);
  if (!phone) return { ...state, step: "phone", error: "invalidPhone" };
  state.phone = phone;

  try {
    if (intent !== "verify") {
      const { sms } = await getMessages();
      const result = await requestCode({
        phone,
        ip: clientIp((await headers()).get("x-forwarded-for"), trustedProxyHops()),
        message: (code) => `${sms.code}: ${code}`,
      });
      if (result.ok) {
        return { ...state, step: "code", sent: true, waitSeconds: result.waitSeconds };
      }
      return {
        ...state,
        step: result.hasCode ? "code" : step,
        error: result.error,
        waitSeconds: result.waitSeconds,
      };
    }

    state.step = "code";
    const code = toAsciiDigits(text(formData, "code")).replace(/[\s\p{Cf}]/gu, "");
    if (!new RegExp(`^\\d{${CODE_LENGTH}}$`).test(code)) {
      return { ...state, error: "invalidCode" };
    }
    const result = await verifyCode(phone, code);
    if (!result.ok) return { ...state, error: result.error };

    await startSession(result.userId);
  } catch (error) {
    console.error("Sign-in failed:", error);
    return { ...state, error: "unavailable" };
  }

  // Outside the try: redirect works by throwing.
  redirect(safeReturnPath(formData.get("next")));
}

/**
 * Signs in with the ID token that Firebase gives the browser after it has
 * checked the SMS code. Returns only if that fails.
 */
export async function firebaseSignInAction(
  token: unknown,
  next: unknown,
): Promise<FirebaseSignInResult> {
  try {
    const result = await verifyFirebaseToken(token);
    if (!result.ok) return { error: result.error };

    await startSession(await userForPhone(result.phone));
  } catch (error) {
    // Only the name: a database error's text could hold the number.
    console.error("Sign-in failed:", error instanceof Error ? error.name : "unknown error");
    return { error: "unavailable" };
  }

  redirect(safeReturnPath(next));
}

/**
 * Signs in with a phone number alone, without proving it. For testing: only
 * with SIGN_IN_MODE=open. The previous state is not trusted.
 */
export async function openSignInAction(
  _previous: SignInState,
  formData: FormData,
): Promise<SignInState> {
  const country = toCountry(formData.get("country"));
  const input = text(formData, "phone").slice(0, 40);
  const state: SignInState = {
    id: Date.now(),
    step: "phone",
    country,
    phone: input,
    waitSeconds: 0,
  };

  if (signInMode() !== "open") {
    console.error("Sign-in without a code is off: SIGN_IN_MODE is not open.");
    return { ...state, error: "unavailable" };
  }

  const phone = parseMobile(input, country);
  if (!phone) return { ...state, error: "invalidPhone" };
  // Saudi numbers only, as with Firebase.
  if (!phone.startsWith("+966")) return { ...state, error: "numberNotAllowed" };

  try {
    const userId = await openUserForPhone(phone);
    if (!userId) return { ...state, error: "tooManyTries" };
    await startSession(userId);
    await keepNewestSessions(userId, MAX_OPEN_SESSIONS_PER_USER);
  } catch (error) {
    // Only the name: a database error's text could hold the number.
    console.error("Sign-in failed:", error instanceof Error ? error.name : "unknown error");
    return { ...state, error: "unavailable" };
  }

  redirect(safeReturnPath(formData.get("next")));
}

export async function signOut() {
  await endSession();
  redirect("/sign-in");
}
