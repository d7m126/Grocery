// Settings from the environment. They are read on use, never at import time,
// so `next build` works without any of them.

const MIN_SECRET_LENGTH = 32;

/** The key for code HMACs. Throws rather than work with a missing or weak key. */
export function getAuthSecret(): string {
  const secret = process.env.AUTH_SECRET ?? "";
  if (secret.length < MIN_SECRET_LENGTH) {
    throw new Error(
      `AUTH_SECRET is not set or is shorter than ${MIN_SECRET_LENGTH} characters. See README.md.`,
    );
  }
  return secret;
}

export type SignInMode = "code" | "firebase";

/**
 * Which way of signing in is on: our own codes (the default) or Firebase. Only
 * one at a time. Null if the setting is wrong: then neither works.
 */
export function signInMode(): SignInMode | null {
  const value = process.env.SIGN_IN_MODE?.trim();
  if (!value) return "code";
  if (value === "code" || value === "firebase") return value;
  console.error('SIGN_IN_MODE must be "code" or "firebase". Nobody can sign in. See README.md.');
  return null;
}

/**
 * Whether signing in by SMS through Firebase is on, next to Google: off unless
 * set to "on". Only used with SIGN_IN_MODE=firebase.
 */
export function smsSignIn(): boolean {
  const value = process.env.SMS_SIGN_IN?.trim();
  if (value === "on") return true;
  if (value && value !== "off") {
    console.error('SMS_SIGN_IN must be "on" or "off"; it is off. See README.md.');
  }
  return false;
}

/** The Firebase project whose tokens are accepted. */
export function getFirebaseProjectId(): string {
  const id = process.env.FIREBASE_PROJECT_ID?.trim() ?? "";
  if (!/^[a-z0-9-]+$/.test(id)) {
    throw new Error("FIREBASE_PROJECT_ID is not set or is not a project ID. See README.md.");
  }
  return id;
}

/** What the browser needs to talk to Firebase. None of it is a secret. */
export type FirebaseWebConfig = { apiKey: string; authDomain: string; projectId: string };

/** Null if a setting is missing or wrong: then nobody can sign in. */
export function firebaseWebConfig(): FirebaseWebConfig | null {
  // Both are checked, so that the log names every one that is wrong.
  let projectId: string | undefined;
  try {
    projectId = getFirebaseProjectId();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
  }
  const apiKey = process.env.FIREBASE_API_KEY?.trim() ?? "";
  if (!/^[A-Za-z0-9_-]+$/.test(apiKey)) {
    console.error("FIREBASE_API_KEY is not set or is not an API key. See README.md.");
    return null;
  }
  if (!projectId) return null;
  return { apiKey, authDomain: `${projectId}.firebaseapp.com`, projectId };
}

function wholeNumber(name: string, fallback: number): number {
  const value = process.env[name]?.trim();
  if (!value) return fallback;
  if (!/^\d+$/.test(value)) {
    console.warn(`${name} is not a whole number; using ${fallback}.`);
    return fallback;
  }
  return Number(value);
}

/** How many codes may be sent in an hour. */
export function sendLimits() {
  return {
    perIp: wholeNumber("SMS_LIMIT_PER_IP_PER_HOUR", 20),
    global: wholeNumber("SMS_LIMIT_GLOBAL_PER_HOUR", 100),
  };
}

/** The most database connections that one running copy of the app opens. */
export function databasePoolMax(): number {
  const size = wholeNumber("DATABASE_POOL_MAX", 10);
  if (size > 0) return size;
  // 0 would let no request through.
  console.warn("DATABASE_POOL_MAX must be 1 or more; using 10.");
  return 10;
}

/**
 * The name that the database's certificate must be for, when the address in
 * DATABASE_URL is not that name. Null if unset. Throws rather than connect with
 * a wrong value.
 */
export function databaseTlsName(): string | null {
  const name = process.env.DATABASE_TLS_NAME?.trim();
  if (!name) return null;
  // A host name: not an address, and without a scheme, a port or a path.
  if (!/^([a-z0-9-]+\.)*[a-z0-9-]*[a-z][a-z0-9-]*$/i.test(name)) {
    throw new Error("DATABASE_TLS_NAME is not a host name. See README.md.");
  }
  return name;
}

/** How many proxies in front of the app add to X-Forwarded-For. */
export function trustedProxyHops(): number {
  return wholeNumber("TRUSTED_PROXY_HOPS", 0);
}
