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

/** How many proxies in front of the app add to X-Forwarded-For. */
export function trustedProxyHops(): number {
  return wholeNumber("TRUSTED_PROXY_HOPS", 0);
}
