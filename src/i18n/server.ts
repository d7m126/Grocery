// For server components. Client components use ./client instead.
import { cookies, headers } from "next/headers";
import { cache } from "react";

import { localeCookie, pickLocale } from "./locales";
import { messages } from "./messages";

export const getLocale = cache(async () =>
  pickLocale(
    (await cookies()).get(localeCookie)?.value,
    (await headers()).get("accept-language"),
  ),
);

export async function getMessages() {
  return messages[await getLocale()];
}
