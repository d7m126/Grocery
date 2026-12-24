import { randomInt } from "node:crypto";

// Saudi mobile prefixes under which any 7 digits make a valid number.
const MOBILE_PREFIXES = ["50", "53", "54", "55", "56", "58", "59"];

/** A made-up but valid Saudi mobile number, so that tests do not share rows. */
export const randomPhone = () =>
  `+966${MOBILE_PREFIXES[randomInt(MOBILE_PREFIXES.length)]}${String(randomInt(10_000_000)).padStart(7, "0")}`;

/** Stands in for the cookies and headers of one request. */
export function fakeRequest() {
  const jar = new Map<string, { value: string; options?: Record<string, unknown> }>();
  const requestHeaders = new Headers({ "accept-language": "en" });
  return {
    jar,
    headers: requestHeaders,
    cookies: {
      get: (name: string) => {
        const cookie = jar.get(name);
        return cookie && { name, value: cookie.value };
      },
      set: (name: string, value: string, options?: Record<string, unknown>) =>
        void jar.set(name, { value, options }),
      delete: (name: string) => void jar.delete(name),
    },
  };
}
