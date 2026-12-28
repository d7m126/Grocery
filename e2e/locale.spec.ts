import { expect, test, type BrowserContext } from "@playwright/test";

import { createSession, setLocale, signIn, switchLanguage } from "./helpers";

const html = { en: '<html lang="en" dir="ltr"', ar: '<html lang="ar" dir="rtl"' };

test.describe("server-rendered language", () => {
  const cases: [string, Record<string, string>, "en" | "ar"][] = [
    ["an English browser", { "accept-language": "en-US,en;q=0.9" }, "en"],
    ["an Arabic browser", { "accept-language": "ar-SA" }, "ar"],
    ["another language", { "accept-language": "fr-FR" }, "ar"],
    ["a saved English choice", { "accept-language": "ar", cookie: "locale=en" }, "en"],
    ["a saved Arabic choice", { "accept-language": "en", cookie: "locale=ar" }, "ar"],
    ["an invalid cookie", { "accept-language": "en", cookie: "locale=fr" }, "en"],
    ["an invalid cookie and no match", { "accept-language": "fr", cookie: "locale=../x" }, "ar"],
  ];

  for (const [name, headers, locale] of cases) {
    test(`for ${name} is ${locale}`, async ({ request }) => {
      const session = `session=${(await createSession()).token}`;
      const cookie = headers.cookie ? `${headers.cookie}; ${session}` : session;

      const response = await request.get("/", { headers: { ...headers, cookie } });

      expect(response.status()).toBe(200);
      expect(new URL(response.url()).pathname).toBe("/");
      expect(await response.text()).toContain(html[locale]);
    });
  }
});

for (const [browser, heading] of [
  ["en-US", "Lists"],
  ["ar-SA", "القوائم"],
] as const) {
  test.describe(`first visit with a ${browser} browser`, () => {
    test.use({ locale: browser });

    test("uses the browser's language", async ({ page, context, baseURL }) => {
      await signIn(context, baseURL!);
      await page.goto("/");

      await expect(page.getByRole("heading", { level: 1 })).toHaveText(heading);
    });
  });
}

test.describe("language switch", () => {
  test.use({ locale: "en-US" });

  test.beforeEach(async ({ context, baseURL }) => {
    await signIn(context, baseURL!);
  });

  const localeCookie = async (context: BrowserContext) =>
    (await context.cookies()).find((cookie) => cookie.name === "locale");

  test("works with the keyboard, stays on the page and is remembered", async ({
    page,
    context,
  }) => {
    await page.goto("/profile?from=test");
    // Survives only if the page is not loaded again.
    await page.evaluate(() => Object.assign(window, { marker: true }));
    // The row is named "Language", the language, and the one it switches to.
    const toArabic = page.getByRole("button", { name: "العربية" });
    await expect(toArabic).toHaveAccessibleName(/Language.*English.*العربية/);
    await expect(toArabic.getByText("العربية")).toHaveAttribute("lang", "ar");

    for (let i = 0; i < 12 && !(await toArabic.evaluate((b) => b === document.activeElement)); i++) {
      await page.keyboard.press("Tab");
    }
    await expect(toArabic).toBeFocused();
    await expect(toArabic).toHaveCSS("outline-style", "solid");
    await page.keyboard.press("Enter");

    await expect(page.locator("html")).toHaveAttribute("lang", "ar");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page).toHaveURL(/\/profile\?from=test$/);
    await expect(page).toHaveTitle("حسابي | بقالة");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("حسابي");
    // The navigation is a client component and must follow too.
    await expect(page.getByRole("navigation", { name: "القائمة الرئيسية" })).toBeVisible();
    expect(await page.evaluate(() => "marker" in window)).toBe(true);

    const cookie = (await localeCookie(context))!;
    expect(cookie).toMatchObject({
      name: "locale",
      value: "ar",
      path: "/",
      sameSite: "Lax",
      httpOnly: true,
      // Also kept when the app is opened without HTTPS.
      secure: false,
    });
    const days = (cookie.expires - Date.now() / 1000) / 86_400;
    expect(days).toBeGreaterThan(364);
    expect(days).toBeLessThan(366);

    await page.reload();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("حسابي");

    await switchLanguage(page, "en", "Space");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Profile");
    expect((await localeCookie(context))!.value).toBe("en");
  });

  test("is in Profile only, for someone signed in", async ({ page }) => {
    for (const path of ["/", "/lists/new", "/inbox", "/sent", "/household", "/contacts", "/no-such-page"]) {
      await page.goto(path);
      await expect(page.getByRole("button", { name: "العربية" }), path).toHaveCount(0);
      await expect(page.getByRole("banner"), path).toHaveCount(0);
      await expect(page.locator("h1"), path).toHaveCount(1);
    }
    await page.goto("/profile");
    await expect(page.getByRole("button", { name: "العربية" })).toHaveCount(1);
    await expect(page.getByRole("banner")).toHaveCount(0);
  });

  test("is on /profile and keeps you there", async ({ page }) => {
    await page.goto("/profile");

    await switchLanguage(page, "ar");

    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    expect(new URL(page.url()).pathname).toBe("/profile");
  });

  for (const path of ["/sign-in", "/no-such-page"]) {
    test(`is at the top of ${path} for a visitor and keeps you there`, async ({ page, context }) => {
      await context.clearCookies({ name: "session" });
      await page.goto(path);

      await switchLanguage(page, "ar");

      await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
      await expect(page.getByRole("banner").getByRole("button", { name: "English" })).toBeVisible();
      expect(new URL(page.url()).pathname).toBe(path);
    });
  }

  test("ignores a language it does not know", async ({ page, context }) => {
    await page.goto("/profile");
    await page.locator('input[name="locale"]').evaluate((input: HTMLInputElement) => {
      input.value = "fr";
    });

    const done = page.waitForResponse((r) => r.request().method() === "POST");
    await page.getByRole("button", { name: "العربية" }).click();
    await done;

    expect(await localeCookie(context)).toBeUndefined();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
  });
});

test.describe("language switch without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("still changes the language", async ({ page, context, baseURL }) => {
    await setLocale(context, baseURL!, "en");
    await signIn(context, baseURL!);
    await page.goto("/profile");

    await switchLanguage(page, "ar");

    await expect(page).toHaveURL(/\/profile$/);
  });
});
