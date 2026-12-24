const BASE = "http://app.invalid";

/** The path to go to after signing in or giving a name. Anything not on this site becomes "/". */
export function safeReturnPath(value: unknown): string {
  // Browsers read "\" as "/", and drop tabs and line breaks from addresses.
  if (typeof value !== "string" || !value.startsWith("/") || /[\\\u0000-\u001f]/.test(value)) {
    return "/";
  }

  let url: URL;
  try {
    url = new URL(value, BASE);
  } catch {
    // Such as "//" or "//[": read as another site's address, but not a valid one.
    return "/";
  }
  // "//host" (also what "/.//host" turns into) means another site.
  if (
    url.origin !== BASE ||
    url.pathname.startsWith("//") ||
    url.pathname === "/sign-in" ||
    url.pathname === "/welcome"
  ) {
    return "/";
  }
  return url.pathname + url.search + url.hash;
}

export function signInPath(returnTo: string): string {
  const path = safeReturnPath(returnTo);
  return path === "/" ? "/sign-in" : `/sign-in?next=${encodeURIComponent(path)}`;
}

/** Where a user without a name is asked for one, before going to `returnTo`. */
export function welcomePath(returnTo: string): string {
  const path = safeReturnPath(returnTo);
  return path === "/" ? "/welcome" : `/welcome?next=${encodeURIComponent(path)}`;
}
