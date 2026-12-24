import { NextResponse, type NextRequest } from "next/server";

import { sessionCookie, sessionCookieOptions } from "@/auth/session-cookie";

// Keeps the session cookie alive while the app is used. It checks nothing:
// pages verify the session against the database.
export function proxy(request: NextRequest) {
  const response = NextResponse.next();
  const token = request.cookies.get(sessionCookie)?.value;

  // Only when a page is opened. On other requests this could undo the cookie
  // that signing in or out sets at the same time.
  if (
    token &&
    request.method === "GET" &&
    request.headers.get("accept")?.includes("text/html")
  ) {
    response.cookies.set(sessionCookie, token, sessionCookieOptions());
  }

  return response;
}

export const config = {
  matcher: ["/((?!api/|_next/|favicon.ico).*)"],
};
