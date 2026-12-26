import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWK } from "jose";

export const PROJECT = "demo-grocery";
export const ISSUER = `https://securetoken.google.com/${PROJECT}`;

/** A self-made RS256 key pair that stands in for one of Google's. */
export async function makeKey(kid: string) {
  const { privateKey, publicKey } = await generateKeyPair("RS256", { extractable: true });
  const jwk: JWK = { ...(await exportJWK(publicKey)), kid, alg: "RS256", use: "sig" };
  return { kid, privateKey, publicKey, jwk };
}

export type Key = Awaited<ReturnType<typeof makeKey>>;

export const keySet = (...keys: Key[]) => createLocalJWKSet({ keys: keys.map((key) => key.jwk) });

/** The claims of a good phone sign-in. A value of undefined leaves the claim out. */
export function claims(phone: string, now: number, changes: Record<string, unknown> = {}) {
  return {
    iss: ISSUER,
    aud: PROJECT,
    sub: "uid-SECRET-SUBJECT",
    iat: now - 10,
    exp: now + 3600,
    auth_time: now - 20,
    phone_number: phone,
    firebase: { sign_in_provider: "phone" },
    ...changes,
  } as Record<string, unknown>;
}

export const sign = (
  key: Key,
  payload: Record<string, unknown>,
  header: Record<string, unknown> = {},
) =>
  new SignJWT(payload)
    .setProtectedHeader({ alg: "RS256", kid: key.kid, typ: "JWT", ...header })
    .sign(key.privateKey);

export const encode = (value: unknown) =>
  Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");
