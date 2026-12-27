// For the server only: checks the ID token that Firebase gives the browser
// after a Google or phone sign-in. Only Google's public keys are needed, no service
// account.
import { createRemoteJWKSet, errors, jwtVerify, type JWTVerifyGetKey } from "jose";

import { getFirebaseProjectId, signInMode, smsSignIn } from "./config";
import { normalizeEmail } from "./email";
import { parseMobile } from "./phone";

const KEYS_URL =
  "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
// A token is about 1000 to 2000 characters.
const MAX_TOKEN_LENGTH = 4096;
// How long after signing in a token can still start a session. Refreshing a
// token in Firebase does not change this time.
const MAX_SIGN_IN_AGE_SECONDS = 5 * 60;
// For a server clock that differs a little from Google's.
const CLOCK_TOLERANCE_SECONDS = 30;

// Fetched on first use and kept for an hour, or until a token names a key that
// is not among them (not within 30 seconds of the last successful fetch). While
// Google cannot be reached, each request may try again; those made at the same
// time share one fetch.
const googleKeys = createRemoteJWKSet(new URL(KEYS_URL), {
  timeoutDuration: 5_000,
  cooldownDuration: 30_000,
  cacheMaxAge: 60 * 60_000,
});

export type FirebaseTokenResult =
  | { ok: true; phone: string }
  | { ok: true; googleId: string; email: string }
  | {
      ok: false;
      error: "invalidToken" | "numberNotAllowed" | "accountDisabled" | "unavailable";
    };

class KeysUnavailable extends Error {}

const nameOf = (error: unknown) => (error instanceof Error ? error.name : "unknown error");

// Tells a token that names no known key apart from keys that cannot be had.
const keyFrom =
  (keys: JWTVerifyGetKey): JWTVerifyGetKey =>
  async (header, token) => {
    if (!header.kid) throw new errors.JWKSNoMatchingKey();
    try {
      return await keys(header, token);
    } catch (error) {
      if (error instanceof errors.JWKSNoMatchingKey) throw error;
      throw new KeysUnavailable(nameOf(error));
    }
  };

// Nothing of the token is logged, and no error object: those of jose hold the
// claims, with the phone number or email.
function invalid(
  reason: string,
  error: "invalidToken" | "accountDisabled" = "invalidToken",
): FirebaseTokenResult {
  console.warn(`A Firebase token was refused: ${reason}.`);
  return { ok: false, error };
}

/**
 * The phone number or Google account that a Firebase ID token proves. `test` replaces the keys
 * and the clock in tests; every check stays the same.
 */
export async function verifyFirebaseToken(
  token: unknown,
  test: { keys?: JWTVerifyGetKey; now?: Date } = {},
): Promise<FirebaseTokenResult> {
  if (signInMode() !== "firebase") {
    console.error("A Firebase token was refused: SIGN_IN_MODE is not firebase.");
    return { ok: false, error: "unavailable" };
  }
  let projectId: string;
  try {
    projectId = getFirebaseProjectId();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    return { ok: false, error: "unavailable" };
  }

  if (typeof token !== "string" || !token || token.length > MAX_TOKEN_LENGTH) {
    return invalid("not a token");
  }

  const now = test.now ?? new Date();
  let claims;
  try {
    ({ payload: claims } = await jwtVerify(token, keyFrom(test.keys ?? googleKeys), {
      // Never "none" or HS256, so tokens of the Auth emulator are refused.
      algorithms: ["RS256"],
      audience: projectId,
      issuer: `https://securetoken.google.com/${projectId}`,
      requiredClaims: ["exp", "iat", "sub", "auth_time"],
      clockTolerance: CLOCK_TOLERANCE_SECONDS,
      currentDate: now,
    }));
  } catch (error) {
    if (error instanceof errors.JWTClaimValidationFailed) {
      return invalid(`${error.code} (${error.claim})`);
    }
    if (error instanceof errors.JOSEError) return invalid(error.code);
    console.error(
      "A Firebase token could not be checked:",
      error instanceof KeysUnavailable ? `no keys from Google (${error.message})` : nameOf(error),
    );
    return { ok: false, error: "unavailable" };
  }

  // What jose does not check.
  const seconds = Math.floor(now.getTime() / 1000);
  const latest = seconds + CLOCK_TOLERANCE_SECONDS;
  const { aud, iat, sub, auth_time: authTime, phone_number: phone } = claims;
  const firebase = claims.firebase as { sign_in_provider?: unknown } | undefined;

  if (aud !== projectId) return invalid("aud is not only this project");
  if (typeof sub !== "string" || !sub) return invalid("no sub");
  if (typeof iat !== "number" || iat > latest) return invalid("issued in the future");
  if (typeof authTime !== "number" || authTime > latest) return invalid("bad auth_time");
  if (seconds - authTime > MAX_SIGN_IN_AGE_SECONDS + CLOCK_TOLERANCE_SECONDS) {
    return invalid("the sign-in is too old");
  }
  if (firebase?.sign_in_provider === "google.com") {
    // Signing in again would not help with these two.
    if (claims.email_verified !== true) {
      return invalid("the email is not verified", "accountDisabled");
    }
    const email = typeof claims.email === "string" ? normalizeEmail(claims.email) : null;
    if (!email) return invalid("no email", "accountDisabled");
    return { ok: true, googleId: sub, email };
  }
  if (firebase?.sign_in_provider !== "phone") return invalid("not a phone or Google sign-in");
  if (!smsSignIn()) {
    console.warn("A Firebase token was refused: SMS_SIGN_IN is not on.");
    return { ok: false, error: "unavailable" };
  }
  if (typeof phone !== "string" || !/^\+[1-9]\d{1,14}$/.test(phone)) {
    return invalid("no phone number");
  }

  // Saudi mobile numbers only, written as our own sign-in writes them, so that
  // existing accounts are found.
  if (!phone.startsWith("+966") || parseMobile(phone, "SA") !== phone) {
    return { ok: false, error: "numberNotAllowed" };
  }
  return { ok: true, phone };
}
