import { expect, test, type Locator, type Page, type Route } from "@playwright/test";
import { randomUUID } from "node:crypto";

import { en } from "../src/i18n/messages/en";
import { createSession, query, setLocale, signIn, toTabs } from "./helpers";

// Larger text, as set in the browser's settings; 32px is 200%.
const largeText = async (page: Page, standard = 32) => {
  const session = await page.context().newCDPSession(page);
  await session.send("Page.enable");
  await session.send("Page.setFontSizes", { fontSizes: { standard, fixed: 26 } });
};

const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

async function fill(userId: string, phone: string) {
  const asker = await createSession("Asker");
  for (let i = 0; i < 10; i++) {
    const other = i ? await createSession("Asker") : asker;
    await query('INSERT INTO "ContactRequest" (id, "senderId", phone) VALUES ($1, $2, $3)', [randomUUID(), other.userId, phone]);
  }
  const list = randomUUID();
  await query('INSERT INTO "GroceryList" (id, "ownerId", name, "updatedAt") VALUES ($1, $2, $3, now())', [list, userId, "Weekly"]);
  await query('INSERT INTO "ListItem" (id, "listId", name) VALUES ($1, $2, $3)', [randomUUID(), list, "Milk"]);
  const sent = randomUUID();
  await query('INSERT INTO "SentList" (id, "senderId", "recipientId", name) VALUES ($1, $2, $3, $4)', [sent, asker.userId, userId, "Weekly"]);
  return ["/", "/lists/new", `/lists/${list}`, "/inbox", `/inbox/list/${sent}`, "/sent", "/household", "/profile", "/contacts", "/no-such-page"];
}

for (const locale of ["en", "ar"] as const) {
  for (const width of [320, 360]) {
    test(`200% text fits a ${width}px screen, in ${locale}`, async ({ page, context, baseURL }) => {
      await setLocale(context, baseURL!, locale);
      const user = await signIn(context, baseURL!);
      const paths = await fill(user.userId, user.phone);
      await page.setViewportSize({ width, height: 700 });
      await largeText(page);

      for (const path of paths) {
        await page.goto(path);
        expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe("32px");
        expect(await overflow(page), path).toBeLessThanOrEqual(0);
        // A list page has a bar of its own instead of the tabs.
        if (path === paths[2]) {
          await expect(page.getByRole("navigation")).toBeHidden();
          await expect(page.locator("#add-name")).toBeVisible();
          continue;
        }
        const links = page.getByRole("navigation").getByRole("link");
        await expect(links).toHaveCount(3);
        for (const link of await links.all()) {
          expect(await link.evaluate((a) => a.scrollWidth - a.clientWidth), path).toBeLessThanOrEqual(0);
          // The badge does not cover the tab's label.
          const clear = await link.evaluate((a) => {
            const badge = a.querySelector("bdi")?.parentElement?.getBoundingClientRect();
            const label = a.querySelector(":scope > span:last-child")!.getBoundingClientRect();
            return !badge || badge.bottom <= label.top + 1;
          });
          expect(clear, path).toBe(true);
        }
      }

      await context.clearCookies({ name: "session" });
      await page.goto("/sign-in");
      expect(await overflow(page), "/sign-in").toBeLessThanOrEqual(0);
      const nameless = await createSession(null);
      await context.addCookies([{ name: "session", value: nameless.token, url: baseURL! }]);
      await page.goto("/welcome");
      expect(await overflow(page), "/welcome").toBeLessThanOrEqual(0);
    });

    test(`normal text keeps the labels of the tabs level and each header on one line at ${width}px, in ${locale}`, async ({ page, context, baseURL }) => {
      await setLocale(context, baseURL!, locale);
      await signIn(context, baseURL!);
      await page.setViewportSize({ width, height: 700 });
      await page.goto("/contacts");
      // The raised button's label is level with the other two.
      const bottoms = await page.getByRole("navigation").getByRole("link").evaluateAll((links) =>
        links.map((link) => Math.round(link.querySelector(":scope > span:last-child")!.getBoundingClientRect().bottom)));
      expect(new Set(bottoms).size).toBe(1);
      // The back arrow and the title share a line.
      const oneLine = async (first: Locator, second: Locator) => {
        const [a, b] = [(await first.boundingBox())!, (await second.boundingBox())!];
        expect(a.y).toBeLessThan(b.y + b.height);
        expect(b.y).toBeLessThan(a.y + a.height);
      };
      const header = page.locator("main header");
      await oneLine(header.getByRole("link"), header.getByRole("heading"));
      await context.clearCookies({ name: "session" });
      await page.goto("/sign-in");
      const banner = page.getByRole("banner");
      await oneLine(banner.locator("span").first(), banner.getByRole("button"));
    });
  }
}

/**
 * Goes through the page with the keyboard, down and back up, and returns the
 * controls that had the focus while partly behind the tabs or off the screen.
 */
async function hiddenWhenFocused(page: Page) {
  const hidden = new Set<string>();
  const count = await page.locator("a[href], button, input, select, textarea").count();
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    window.scrollTo(0, 0);
  });
  let seen = 0;
  for (const key of ["Tab", "Shift+Tab"]) {
    for (let i = 0; i < count + 2; i++) {
      await page.keyboard.press(key);
      const found = await page.evaluate(() => {
        const element = document.activeElement;
        const tabs = document.querySelector("nav:has(a[href='/profile'])")!;
        // A list page has its own bar instead, which may or may not stick.
        const own = document.querySelector("main [data-bottom-bar]");
        const nav = own ?? tabs;
        if (!element || element === document.body || nav.contains(element)) return null;
        const box = element.getBoundingClientRect();
        const bottom = own && getComputedStyle(own).position !== "sticky"
          ? window.innerHeight
          : Math.min(nav.getBoundingClientRect().top, window.innerHeight);
        // Nor behind the page's header, where that stays at the top.
        const header = document.querySelector("main header");
        const top = header && !header.contains(element) && getComputedStyle(header).position === "sticky"
          ? header.getBoundingClientRect().bottom : 0;
        // Nor behind the raised button, which stands over the bar.
        const raised = tabs.querySelector("a[href='/lists/new'] > span")!.getBoundingClientRect();
        const covered = !own && box.bottom > raised.top + 1 && box.left < raised.right && box.right > raised.left;
        const ok = box.top >= top - 1 && box.bottom <= bottom + 1 && !covered;
        const name = element.getAttribute("aria-label") || element.textContent || element.id;
        return { ok, what: `${element.tagName} ${name} (${Math.round(box.top)}-${Math.round(box.bottom)}, tabs at ${Math.round(bottom)})` };
      });
      if (found) seen += 1;
      if (found && !found.ok) hidden.add(`${key}: ${found.what}`);
    }
  }
  expect(seen).toBeGreaterThan(0);
  return [...hidden];
}

// 125% and 150% of the usual 16px, and 200%.
for (const [percent, size] of [[125, 20], [150, 24], [200, 32]] as const) {
  for (const width of [320, 360]) {
    for (const withNotice of [false, true]) {
      test(`${percent}% text: the focused control is not behind the tabs at ${width}px, ${withNotice ? "with" : "without"} a notice`, async ({ page, context, baseURL }) => {
      await setLocale(context, baseURL!, "en");
      const user = await signIn(context, baseURL!);
      const paths = await fill(user.userId, user.phone);
      const list = paths[2];
      await page.setViewportSize({ width, height: 700 });
      await largeText(page, size);
      await page.goto(list, { waitUntil: "networkidle" });
      const notice = page.getByRole("region", { name: en.lists.notSavedTitle, exact: true });
      if (withNotice) {
        const held: Route[] = [];
        await page.route("**/*", (route) =>
          route.request().headers()["next-action"] ? void held.push(route) : route.fallback());
        await page.locator("#add-name").fill("Eggs");
        await page.locator("#add-name").press("Enter");
        await expect.poll(() => held.length).toBe(1);
        await toTabs(page);
        await page.locator('nav a[href="/profile"]').click();
        await page.locator('main a[href="/inbox"]').click();
        await expect(page).toHaveURL(`${baseURL}/inbox`);
        await held[0].abort();
        await expect(notice).toBeVisible();
      }
      // By the tabs and links, since loading a page would drop the notice.
      for (const hrefs of [["/profile", "/inbox"], ["/profile"], ["/profile", "/contacts"], ["/profile", "/household"], ["/lists/new"], ["/"], ["/", list]]) {
        // From a list page the tabs are reached by its arrow.
        await toTabs(page);
        for (const href of hrefs) {
          await page.locator(`a[href="${href}"]`).first().click();
          await expect(page).toHaveURL(`${baseURL}${href}`);
          await page.waitForLoadState("networkidle");
        }
        await expect(notice).toHaveCount(withNotice && hrefs.at(-1) !== list ? 1 : 0);
        expect(await hiddenWhenFocused(page), hrefs.at(-1)).toEqual([]);
      }
    });
  }
}
}

test("normal text keeps the header in place and the room left for it and the tabs", async ({ page, context, baseURL }) => {
  await setLocale(context, baseURL!, "en");
  await signIn(context, baseURL!);
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto("/");
  await expect(page.locator("main header")).toHaveCSS("position", "sticky");
  await expect(page.locator("html")).toHaveCSS("scroll-padding-top", "80px");
  await expect(page.locator("html")).toHaveCSS("scroll-padding-bottom", "104px");
});
