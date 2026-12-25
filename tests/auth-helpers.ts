let phones = 0;

/**
 * A valid Saudi mobile number that no other call of this run returns: the worker
 * and a count within it. The database is emptied before each run.
 */
export const randomPhone = () => {
  const worker = Number(process.env.VITEST_WORKER_ID ?? 0);
  phones += 1;
  if (worker > 999 || phones > 9999) throw new Error("Out of test phone numbers");
  return `+96650${String(worker * 10_000 + phones).padStart(7, "0")}`;
};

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
