import { expect, test } from "@playwright/test";

import { lowContrastTexts, setLocale, signIn } from "./helpers";

// No page can fail on its own yet, so the server's answer for the inbox page is
// altered to carry a render error, once.
for (const [locale, tab, title, text, retry, heading] of [
  ["en", "Inbox", "Something went wrong", "Please try again in a moment.", "Try again", "Inbox"],
  ["ar", "الوارد", "حدث خطأ", "حاول مرة أخرى بعد قليل.", "حاول مرة أخرى", "الوارد"],
] as const) {
  test(`shows a translated error page that can retry (${locale})`, async ({
    page,
    context,
    baseURL,
  }) => {
    await setLocale(context, baseURL!, locale);
    await signIn(context, baseURL!);
    let broken = false;
    await page.route("**/inbox*", async (route) => {
      const headers = route.request().headers();
      if (broken || !headers.rsc || headers["next-router-prefetch"]) {
        return route.continue();
      }
      const response = await route.fetch();
      const payload = await response.text();
      // The row holding the page's heading and content.
      const body = payload.replace(/^([0-9a-f]+):\[\["\$","h1".*$/m, '$1:E{"digest":"test"}');
      broken = body !== payload;
      await route.fulfill({ response, body });
    });
    await page.goto("/");

    await page.getByRole("navigation").getByRole("link", { name: tab }).click();

    await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
    expect(broken).toBe(true);
    await expect(page.getByText(text)).toBeVisible();
    // The layout stays, so people can still go elsewhere.
    await expect(page.getByRole("navigation")).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", locale);
    const button = page.getByRole("button", { name: retry });
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(await lowContrastTexts(page)).toEqual([]);

    await button.click();

    await expect(page.getByRole("heading", { level: 1 })).toHaveText(heading);
  });
}
