import { expect, test, type Locator } from "@playwright/test";

import { lowContrastTexts, setLocale, signIn, type Locale } from "./helpers";

const locales = {
  en: {
    appName: "Grocery",
    description: "Send grocery lists to your contacts.",
    nav: "Main",
    tabs: ["Lists", "Inbox", "Household", "Profile"],
    empty: ["No lists yet", "Your inbox is empty", "No household yet"],
    profile: ["Your phone number", "Sign out"],
    notFound: ["Page not found", "Go to your lists"],
    // The only text allowed in the other script: the switch.
    other: "العربية",
    foreign: /\p{Script=Arabic}/u,
  },
  ar: {
    appName: "بقالة",
    description: "أرسل قوائم المشتريات إلى جهات اتصالك.",
    nav: "القائمة الرئيسية",
    tabs: ["القوائم", "الوارد", "البيت", "حسابي"],
    empty: ["لا توجد قوائم بعد", "صندوق الوارد فارغ", "لا يوجد بيت بعد"],
    profile: ["رقم جوالك", "تسجيل الخروج"],
    notFound: ["الصفحة غير موجودة", "اذهب إلى قوائمك"],
    other: "English",
    foreign: /\p{Script=Latin}/u,
  },
};
const paths = ["/", "/inbox", "/household", "/profile"];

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
      ({ phone } = await signIn(context, baseURL!));
    });

    test("each tab opens its page and is marked as current", async ({ page }) => {
      await page.goto("/");
      const nav = page.getByRole("navigation", { name: text.nav });
      await expect(nav.getByRole("link")).toHaveText(text.tabs);

      // Ends on "/" again, so every tab is reached by a click.
      for (const index of [1, 2, 3, 0]) {
        await nav.getByRole("link", { name: text.tabs[index] }).click();

        await expect(page).toHaveURL(new URL(paths[index], page.url()).href);
        await expect(page.getByRole("heading", { level: 1 })).toHaveText(text.tabs[index]);
        if (paths[index] === "/profile") {
          const [label, signOut] = text.profile;
          const main = page.getByRole("main");
          await expect(main.getByText(label)).toBeVisible();
          // Shown in the international format, with spaces.
          const digits = phone.slice(4).split("").join(" ?");
          await expect(main.locator("bdi[dir=ltr]")).toHaveText(new RegExp(`^\\+966 ?${digits}$`));
          await expect(main.getByRole("button", { name: signOut })).toBeVisible();
        } else {
          await expect(page.getByRole("heading", { level: 2 })).toHaveText(text.empty[index]);
        }
        const current = nav.locator("[aria-current]");
        await expect(current).toHaveCount(1);
        await expect(current).toHaveAttribute("aria-current", "page");
        await expect(current).toHaveText(text.tabs[index]);
      }
    });

    test("has translated titles, descriptions, texts and labels", async ({ page }) => {
      for (const [index, path] of [...paths, "/no-such-page"].entries()) {
        await page.goto(path);
        const title = index === 0 ? text.appName : `${text.tabs[index] ?? text.notFound[0]} | ${text.appName}`;
        await expect(page).toHaveTitle(title);
        await expect(page.locator('meta[name="description"]')).toHaveAttribute(
          "content",
          text.description,
        );

        const visible = await page.locator("body").innerText();
        expect(visible.replace(text.other, "")).not.toMatch(text.foreign);
        const labels = await page
          .locator("[aria-label], [title], [alt], [placeholder]")
          .evaluateAll((elements) =>
            elements.flatMap((element) =>
              ["aria-label", "title", "alt", "placeholder"]
                .map((name) => element.getAttribute(name))
                .filter((value) => value !== null),
            ),
          );
        expect(labels.join(" ")).not.toMatch(text.foreign);
      }
    });

    test("is mirrored to match the reading direction", async ({ page }) => {
      await page.goto("/");
      const nav = page.getByRole("navigation");
      const x = async (locator: Locator) => (await locator.boundingBox())!.x;
      const tabs = await Promise.all(text.tabs.map((name) => x(nav.getByRole("link", { name }))));
      const name = await x(page.getByRole("banner").getByText(text.appName));
      const button = await x(page.getByRole("button", { name: text.other }));
      const ascending = [...tabs].sort((a, b) => a - b);

      expect(tabs).toEqual(locale === "en" ? ascending : ascending.reverse());
      expect(name < button).toBe(locale === "en");
    });

    for (const width of [320, 412]) {
      test(`fits a ${width}px phone with large enough touch targets`, async ({ page }) => {
        await page.setViewportSize({ width, height: 568 });

        for (const path of [...paths, "/no-such-page"]) {
          await page.goto(path);

          const overflow = await page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
          );
          expect(overflow, path).toBeLessThanOrEqual(0);
          await expectTouchSize(page.getByRole("button", { name: text.other }));
          for (const link of await page.getByRole("navigation").getByRole("link").all()) {
            await expectTouchSize(link);
            // A label wider than its tab would run into its neighbour.
            expect(await link.evaluate((a) => a.scrollWidth - a.clientWidth), path).toBeLessThanOrEqual(0);
          }
          if (path === "/profile") {
            await expectTouchSize(page.getByRole("button", { name: text.profile[1] }));
          }
          // Stays at the bottom of the screen.
          const nav = (await page.getByRole("navigation").boundingBox())!;
          expect(nav.y + nav.height).toBeCloseTo(568, 0);
        }
        await expectTouchSize(page.getByRole("link", { name: text.notFound[1] }));
      });
    }

    test("has enough text contrast", async ({ page }) => {
      for (const path of [...paths, "/no-such-page"]) {
        await page.goto(path);

        expect(await lowContrastTexts(page), path).toEqual([]);
      }
    });

    test("loads nothing from other sites", async ({ page, baseURL }) => {
      const urls: string[] = [];
      page.on("request", (request) => urls.push(request.url()));

      for (const path of [...paths, "/no-such-page"]) {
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
