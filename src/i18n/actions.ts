"use server";

import { cookies } from "next/headers";

import { isLocale, localeCookie } from "./locales";

const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

export async function setLocale(formData: FormData) {
  const locale = formData.get("locale");
  if (!isLocale(locale)) {
    return;
  }

  // Changing a cookie here makes Next.js render the current page again.
  (await cookies()).set(localeCookie, locale, {
    path: "/",
    maxAge: ONE_YEAR_SECONDS,
    sameSite: "lax",
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
  });
}
