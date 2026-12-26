// The web app manifest, which is in one language: the layout links to the one
// that the page is in. It needs no session.
import type { NextRequest } from "next/server";

import { defaultLocale, direction, isLocale } from "@/i18n/locales";
import { messages } from "@/i18n/messages";

const icon = (name: string, size: number, purpose: "any" | "maskable") => ({
  src: `/icons/${name}.png`,
  sizes: `${size}x${size}`,
  type: "image/png",
  purpose,
});

export function GET(request: NextRequest) {
  const lang = request.nextUrl.searchParams.get("lang");
  const locale = isLocale(lang) ? lang : defaultLocale;
  const { appName, description } = messages[locale];

  return Response.json(
    {
      // The same app in both languages.
      id: "/",
      name: appName,
      short_name: appName,
      description,
      lang: locale,
      dir: direction(locale),
      start_url: "/",
      scope: "/",
      display: "standalone",
      // As in src/app/globals.css.
      theme_color: "#ffffff",
      background_color: "#f4f7f5",
      icons: [
        icon("icon-192", 192, "any"),
        icon("icon-512", 512, "any"),
        icon("maskable-512", 512, "maskable"),
      ],
    },
    { headers: { "Content-Type": "application/manifest+json" } },
  );
}
