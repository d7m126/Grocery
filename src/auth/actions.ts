"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { getMessages } from "@/i18n/server";

import { clientIp } from "./client-ip";
import { CODE_LENGTH, requestCode, verifyCode } from "./codes";
import { trustedProxyHops } from "./config";
import { toAsciiDigits } from "./digits";
import { parseMobile, toCountry } from "./phone";
import { safeReturnPath } from "./return-path";
import { endSession, startSession } from "./session";
import type { SignInState } from "./sign-in-state";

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

export async function signOut() {
  await endSession();
  redirect("/sign-in");
}
