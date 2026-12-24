// Shared with src/proxy.ts, so this file must not import anything heavy.
export const sessionCookie = "session";

export const SESSION_SECONDS = 60 * 60 * 24 * 30;

export function sessionCookieOptions() {
  return {
    path: "/",
    maxAge: SESSION_SECONDS,
    sameSite: "lax",
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
  } as const;
}
