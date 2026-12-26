import type { Messages } from "@/i18n/messages";

/** What the sign-in form shows. Errors are keys, so they follow the language. */
export type SignInState = {
  /** Changes with every answer, to restart the form and the countdown. */
  id: number;
  step: "phone" | "code";
  country: string;
  phone: string;
  /** Seconds before another code may be requested. */
  waitSeconds: number;
  error?: keyof Messages["signIn"]["errors"];
  sent?: boolean;
};

/** Why a Firebase sign-in did not work. */
export type FirebaseSignInResult = {
  /**
   * invalidToken: sign in with Firebase again. numberNotAllowed: not a Saudi
   * mobile number. unavailable: our side cannot check or save it right now.
   */
  error: "invalidToken" | "numberNotAllowed" | "unavailable";
};
