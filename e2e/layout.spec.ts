import { expect, test, type Locator } from "@playwright/test";

import { ar } from "../src/i18n/messages/ar";
import { en } from "../src/i18n/messages/en";
import { lowContrastTexts, setLocale, signIn, type Locale } from "./helpers";

const locales = {
  en: {
    m: en,
    appName: "Grocery",
    description: "Send grocery lists to your contacts.",
    nav: "Main",
    tabs: ["Lists", "New list", "Profile"],
    signOut: "Sign out",
    notFound: ["Page not found", "Go to your lists"],
    // The only text allowed in the other script: the switch.
    other: "العربية",
    foreign: /\p{Script=Arabic}/u,
  },
  ar: {
    m: ar,
    appName: "بقالة",
    description: "أرسل قوائم المشتريات إلى جهات اتصالك.",
    nav: "القائمة الرئيسية",
    tabs: ["القوائم", "قائمة جديدة", "حسابي"],
    signOut: "تسجيل الخروج",
    notFound: ["الصفحة غير موجودة", "اذهب إلى قوائمك"],
    other: "English",
    foreign: /\p{Script=Latin}/u,
  },
};
const tabPaths = ["/", "/lists/new", "/profile"];
/** The signed-in pages, and the title of each. */
const pagesOf = (m: typeof en) =>
  [
    ["/", m.lists.title],
    ["/lists/new", m.lists.newList],
    ["/profile", m.profile.title],
    ["/contacts", m.contacts.title],
    ["/household", m.household.title],
    ["/inbox", m.inbox.title],
    ["/sent", m.inbox.title],
    ["/no-such-page", m.notFound.title],
  ] as const;
const paths = pagesOf(en).map(([path]) => path);

async function expectTouchSize(target: Locator) {
  const box = (await target.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.width).toBeGreaterThanOrEqual(44);
}

for (const locale of Object.keys(locales) as Locale[]) {
  const text = locales[locale];

  test.describe(`layout in ${locale}`, () => {
    let phone: string;

    test.beforeEach(async ({ context, baseURL }) => {
      await setLocale(context, baseURL!, locale);
      // A name in the page's own language: it is shown on Profile.
      ({ phone } = await signIn(context, baseURL!, locale === "ar" ? "سارة" : "Sara"));
    });

    test("each tab opens its page and is marked as current", async ({ page }) => {
      await page.goto("/");
      const nav = page.getByRole("navigation", { name: text.nav });
      await expect(nav.getByRole("link")).toHaveText(text.tabs);

      // Ends on "/" again, so every tab is reached by a click.
      for (const index of [1, 2, 0]) {
        await nav.getByRole("link", { name: text.tabs[index] }).click();

        await expect(page).toHaveURL(new URL(tabPaths[index], page.url()).href);
        await expect(page.getByRole("heading", { level: 1 })).toHaveText(text.tabs[index]);
        await expect(page.locator("h1")).toHaveCount(1);
        const main = page.getByRole("main");
        if (index === 0) {
          await expect(page.getByRole("heading", { level: 2 })).toHaveText(text.m.lists.emptyTitle);
          await expect(main.getByRole("link", { name: text.m.lists.makeList })).toHaveAttribute("href", "/lists/new");
          await expect(main.getByRole("link", { name: text.m.contacts.add })).toHaveAttribute("href", "/contacts");
          // No form to make a list here any more.
          await expect(main.locator("form, input")).toHaveCount(0);
        } else if (index === 2) {
          // Shown in the international format, with spaces.
          const digits = phone.slice(4).split("").join(" ?");
          await expect(main.locator("bdi[dir=ltr]")).toHaveText(new RegExp(`^\\+966 ?${digits}$`));
          await expect(main.getByRole("button", { name: text.signOut })).toBeVisible();
        }
        const current = nav.locator("[aria-current]");
        await expect(current).toHaveCount(1);
        await expect(current).toHaveAttribute("aria-current", "page");
        await expect(current).toHaveText(text.tabs[index]);
      }
    });

    test("the rows of Profile lead to their pages, and the back arrow leads back", async ({ page }) => {
      const nav = page.getByRole("navigation", { name: text.nav });
      const back = page.getByRole("link", { name: text.m.back, exact: true });
      for (const [path, title] of [
        ["/contacts", text.m.contacts.title],
        ["/household", text.m.household.title],
        ["/inbox", text.m.inbox.title],
      ]) {
        await page.goto("/profile");
        await page.locator(`main a[href="${path}"]`).click();
        await expect(page).toHaveURL((url) => url.pathname === path);
        await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
        await expect(page.locator("h1")).toHaveCount(1);
        const current = nav.locator("[aria-current]");
        await expect(current).toHaveText(text.tabs[2]);
        await expect(current).toHaveAttribute("aria-current", "true");
        await expectTouchSize(back);
        await back.click();
        await expect(page).toHaveURL((url) => url.pathname === "/profile");
      }
      // The history row is named after what it holds.
      await expect(page.locator('main a[href="/inbox"]')).toContainText(text.m.profile.historyText);
      await page.goto("/sent");
      await expect(nav.locator("[aria-current]")).toHaveText(text.tabs[2]);
      await expect(back).toHaveAttribute("href", "/profile");
    });

    test("counts the people in words", async ({ page }) => {
      await page.goto("/profile");
      await expect(page.locator('main a[href="/contacts"]')).toContainText(text.m.profile.people.zero);
      await expect(page.locator('main a[href="/household"]')).toContainText(text.m.profile.noHousehold);
    });

    test("has translated titles, descriptions, texts and labels", async ({ page }) => {
      for (const [path, heading] of pagesOf(text.m)) {
        await page.goto(path);
        const title = path === "/" ? text.appName : `${path === "/sent" ? text.m.sending.sentTitle : heading} | ${text.appName}`;
        await expect(page).toHaveTitle(title);
        await expect(page.getByRole("heading", { level: 1 })).toHaveText(heading);
        await expect(page.locator("h1")).toHaveCount(1);
        await expect(page.locator('meta[name="description"]')).toHaveAttribute(
          "content",
          text.description,
        );

        const visible = await page.locator("body").innerText();
        expect(visible.replace(text.other, ""), path).not.toMatch(text.foreign);
        const labels = await page
          .locator("[aria-label], [title], [alt], [placeholder]")
          .evaluateAll((elements) =>
            elements.flatMap((element) =>
              ["aria-label", "title", "alt", "placeholder"]
                .map((name) => element.getAttribute(name))
                .filter((value) => value !== null),
            ),
          );
        expect(labels.join(" "), path).not.toMatch(text.foreign);
      }
    });

    test("is mirrored to match the reading direction", async ({ page, context }) => {
      await page.goto("/contacts");
      const nav = page.getByRole("navigation");
      const x = async (locator: Locator) => (await locator.boundingBox())!.x;
      const tabs = await Promise.all(text.tabs.map((name) => x(nav.getByRole("link", { name }))));
      const ascending = [...tabs].sort((a, b) => a - b);
      expect(tabs).toEqual(locale === "en" ? ascending : ascending.reverse());

      const back = await x(page.getByRole("link", { name: text.m.back, exact: true }));
      const heading = await x(page.getByRole("heading", { level: 1 }));
      expect(back < heading).toBe(locale === "en");

      await context.clearCookies({ name: "session" });
      await page.goto("/sign-in");
      const name = await x(page.getByRole("banner").getByText(text.appName));
      const button = await x(page.getByRole("button", { name: text.other }));
      expect(name < button).toBe(locale === "en");
    });

    for (const width of [320, 412]) {
      test(`fits a ${width}px phone with large enough touch targets`, async ({ page }) => {
        await page.setViewportSize({ width, height: 568 });

        for (const path of paths) {
          await page.goto(path);

          const overflow = await page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
          );
          expect(overflow, path).toBeLessThanOrEqual(0);
          for (const link of await page.getByRole("navigation").getByRole("link").all()) {
            await expectTouchSize(link);
            // A label wider than its tab would run into its neighbour.
            expect(await link.evaluate((a) => a.scrollWidth - a.clientWidth), path).toBeLessThanOrEqual(0);
          }
          if (path === "/profile") {
            for (const control of await page.locator("main :is(a, button)").all()) {
              if (await control.isVisible()) await expectTouchSize(control);
            }
          }
          // Stays at the bottom of the screen.
          const nav = (await page.getByRole("navigation").boundingBox())!;
          expect(nav.y + nav.height).toBeCloseTo(568, 0);
        }
        await expectTouchSize(page.getByRole("link", { name: text.notFound[1] }));
      });
    }

    test("has enough text contrast", async ({ page }) => {
      for (const path of paths) {
        await page.goto(path);

        expect(await lowContrastTexts(page), path).toEqual([]);
      }
      await page.goto("/profile");
      await page.getByRole("button", { name: text.m.profile.edit, exact: true }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
      expect(await lowContrastTexts(page), "sheet").toEqual([]);
    });

    test("loads nothing from other sites", async ({ page, baseURL }) => {
      const urls: string[] = [];
      page.on("request", (request) => urls.push(request.url()));

      for (const path of paths) {
        await page.goto(path, { waitUntil: "networkidle" });
      }

      expect(urls.length).toBeGreaterThan(0);
      expect(
        urls.filter((url) => !url.startsWith("data:") && new URL(url).origin !== baseURL),
      ).toEqual([]);
    });

    test("shows a translated 404 page that leads home", async ({ page }) => {
      for (const path of ["/no-such-page", "/inbox/deeper"]) {
        const response = await page.goto(path);

        expect(response?.status()).toBe(404);
        await expect(page.locator("html")).toHaveAttribute("lang", locale);
        await expect(page.getByRole("heading", { level: 1 })).toHaveText(text.notFound[0]);
        await expect(page.locator("[aria-current]")).toHaveCount(0);
      }

      await page.getByRole("link", { name: text.notFound[1] }).click();

      await expect(page.getByRole("heading", { level: 1 })).toHaveText(text.tabs[0]);
    });
  });
}
