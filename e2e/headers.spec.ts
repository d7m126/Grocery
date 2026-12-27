// The response headers of the built app, on pages, API routes and files.
import { expect, test, type APIResponse } from "@playwright/test";

import { firebaseURL } from "./firebase/settings";
import { setLocale, signIn } from "./helpers";

function expectHeaders(response: APIResponse) {
  const headers = response.headers();
  expect(headers).toMatchObject({
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "content-security-policy": "frame-ancestors 'none'",
    "referrer-policy": "strict-origin-when-cross-origin",
    "strict-transport-security": "max-age=31536000",
  });
  expect(headers).not.toHaveProperty("x-powered-by");
}

test("pages, redirects, API routes and static files have them", async ({ request }) => {
  const signInPage = await request.get("/sign-in");
  const [script] = (await signInPage.text()).match(/\/_next\/static\/[^"\\]+\.js/)!;

  for (const [path, status] of [
    ["/sign-in", 200],
    ["/", 307],
    ["/no-such-page", 404],
    ["/api/health", 200],
    ["/api/badges", 401],
    ["/icon.svg", 200],
    ["/favicon.ico", 200],
    ["/manifest", 200],
    [script, 200],
  ] as const) {
    await test.step(path, async () => {
      const response = await request.get(path, { maxRedirects: 0 });
      expect(response.status()).toBe(status);
      expectHeaders(response);
    });
  }
});

test("a signed-in page has them", async ({ page, context, baseURL }) => {
  await setLocale(context, baseURL!, "en");
  await signIn(context, baseURL!);
  const response = await page.request.get("/");
  expect(response.status()).toBe(200);
  expectHeaders(response);
});

test("the Firebase mode server sends them too", async ({ request }) => {
  const response = await request.get(`${firebaseURL}/sign-in`);
  expect(response.status()).toBe(200);
  expectHeaders(response);
});
