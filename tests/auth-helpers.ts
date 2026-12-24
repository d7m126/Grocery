import { randomInt } from "node:crypto";

/** A made-up but valid Saudi mobile number, so that tests do not share rows. */
export const randomPhone = () => `+96650${String(randomInt(10_000_000)).padStart(7, "0")}`;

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
