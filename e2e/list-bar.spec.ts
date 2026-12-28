import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";

import { ar } from "../src/i18n/messages/ar";
import { en } from "../src/i18n/messages/en";
import { formatCount } from "../src/lists/format";
import {
  addField,
  addItem,
  createSession,
  expectSent,
  isClippedAway,
  itemRows,
  lowContrastTexts,
  openListOptions,
  query,
  sendButton,
  setLocale,
  sheet,
  signIn,
  type Locale,
} from "./helpers";

// The bar at the bottom of a list, the send page and the page after sending.

// Long names without spaces are the worst case for a narrow screen.
const data = {
  en: {
    m: en, me: "Sara", a: "A".repeat(50), b: "B".repeat(50),
    list: "L".repeat(60), item: "I".repeat(80), note: "N".repeat(200),
  },
  ar: {
    m: ar, me: "سارة", a: "ا".repeat(50), b: "ب".repeat(50),
    list: "م".repeat(60), item: "ح".repeat(80), note: "ن".repeat(200),
  },
};

async function openUser(browser: Browser, baseURL: string, locale: Locale, name: string, js = true) {
  const context = await browser.newContext({ baseURL, javaScriptEnabled: js });
  await setLocale(context, baseURL, locale);
  const user = await signIn(context, baseURL, name);
  const page = await context.newPage();
  await page.setViewportSize({ width: 320, height: 640 });
  return { ...user, name, context, page };
}
type User = Awaited<ReturnType<typeof openUser>>;

const befriend = (one: string, other: string) =>
  query('INSERT INTO "Contact" ("userAId", "userBId") VALUES ($1, $2)', [one, other].sort());

async function makeList(owner: User, name: string, items: string[] = [], note: string | null = null) {
  const id = randomUUID();
  await query('INSERT INTO "GroceryList" (id, "ownerId", name, "updatedAt") VALUES ($1, $2, $3, now())', [id, owner.userId, name]);
  await addRows(id, items, note);
  return id;
}

async function makeHouseholdList(owner: User, name: string, items: string[]) {
  const [home, id] = [randomUUID(), randomUUID()];
  await query('INSERT INTO "Household" (id, name) VALUES ($1, $2)', [home, "Home"]);
  await query('INSERT INTO "HouseholdMember" ("userId", "householdId") VALUES ($1, $2)', [owner.userId, home]);
  await query('INSERT INTO "GroceryList" (id, "householdId", name, "updatedAt") VALUES ($1, $2, $3, now())', [id, home, name]);
  await addRows(id, items);
  return id;
}

async function addRows(list: string, names: string[], note: string | null = null) {
  for (const name of names) {
    await query(
      `INSERT INTO "ListItem" (id, "listId", name, quantity, unit, note, "createdAt")
       VALUES ($1, $2, $3, '1.5', 'litre', $4, clock_timestamp())`,
      [randomUUID(), list, name, note],
    );
  }
}

const main = (page: Page) => page.getByRole("main");
const button = (scope: Page | Locator, name: string) => scope.getByRole("button", { name, exact: true });
const link = (scope: Page | Locator, name: string) => scope.getByRole("link", { name, exact: true });
const bar = (page: Page) => page.locator("main [data-bottom-bar]");
const heading = (page: Page) => page.getByRole("heading", { level: 1 });
const toEnd = (page: Page) => page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
const many = Array.from({ length: 25 }, (_, i) => `Item ${i + 1}`);

const largeText = async (page: Page) => {
  const session = await page.context().newCDPSession(page);
  await session.send("Page.enable");
  await session.send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 26 } });
};

/** How far the element reaches under the bar, if the bar stays on the screen. */
const behindBar = (target: Locator) =>
  target.evaluate((element) => {
    const own = document.querySelector("main [data-bottom-bar]")!;
    const bottom = getComputedStyle(own).position === "sticky" ? own.getBoundingClientRect().top : window.innerHeight;
    return element.getBoundingClientRect().bottom - bottom;
  });

/** No sideways scrolling, readable, and every control big enough and across the screen. */
async function expectFits(page: Page) {
  const what = page.url();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), what).toBeLessThanOrEqual(0);
  expect(await lowContrastTexts(page), what).toEqual([]);
  // A checkbox is reached through the label around it.
  const controls = page.locator("main :is(button, a, select, label:has(input[type=checkbox]), input:not([type=hidden]):not([type=checkbox]))");
  for (const control of await controls.all()) {
    if (!(await control.isVisible()) || (await isClippedAway(control))) continue;
    const box = (await control.boundingBox())!;
    const html = await control.evaluate((node) => node.outerHTML.slice(0, 120));
    expect.soft(box.height, html).toBeGreaterThanOrEqual(44);
    expect.soft(box.width, html).toBeGreaterThanOrEqual(44);
    expect.soft(box.x, html).toBeGreaterThanOrEqual(0);
    expect.soft(box.x + box.width, html).toBeLessThanOrEqual(320.5);
  }
}

/** The sheet is on the screen, and everything in it can be brought into view. */
async function expectSheetFits(page: Page) {
  const dialog = sheet(page);
  await expect(dialog).toBeVisible();
  expect(await dialog.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0);
  const box = (await dialog.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(320);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(641);
  for (const control of await dialog.locator("button, a, input:not([type=hidden]), select").all()) {
    if (await isClippedAway(control)) continue;
    await control.scrollIntoViewIfNeeded();
    await expect(control).toBeInViewport({ ratio: 0.99 });
  }
  await expectFits(page);
}

for (const locale of ["en", "ar"] as const) {
  const d = data[locale];
  const t = d.m.lists;
  const s = d.m.sending;

  test.describe(`the bottom bar and sending in ${locale}`, () => {
    for (const household of [false, true]) {
      test(`the last row of a ${household ? "household" : "own"} list is never behind the bar`, async ({ browser, baseURL }) => {
        const me = await openUser(browser, baseURL!, locale, d.me);
        const { page } = me;
        const names = [...many, d.item];
        const id = household ? await makeHouseholdList(me, d.list, names) : await makeList(me, d.list, names, d.note);
        await page.goto(`/${household ? "household/" : ""}lists/${id}`, { waitUntil: "networkidle" });
        await expect(page.getByRole("navigation")).toBeHidden();
        await expect(bar(page)).toHaveCSS("position", "sticky");
        // Stays at the bottom of the screen, before and after scrolling.
        for (const scroll of [() => page.evaluate(() => window.scrollTo(0, 0)), () => toEnd(page)]) {
          await scroll();
          const box = (await bar(page).boundingBox())!;
          expect(box.y + box.height).toBeCloseTo(640, 0);
        }
        const rows = main(page).getByRole("list").getByRole("listitem");
        await expect(rows).toHaveCount(26);
        expect(await behindBar(rows.last())).toBeLessThanOrEqual(0.5);
        await expect(rows.last()).toBeInViewport();
        if (!household) expect(await behindBar(main(page).getByText(t.tapToEdit))).toBeLessThanOrEqual(0.5);

        // Nor is what the keyboard reaches, going down.
        await page.evaluate(() => window.scrollTo(0, 0));
        const openers = main(page).locator('button[id^="open-"]');
        await openers.first().focus();
        for (let i = 1; i < 26; i++) {
          await openers.nth(i - 1).press("Tab");
          // A household item has its two marks before its options.
          for (let k = 0; k < 4 && !(await openers.nth(i).evaluate((node) => node === document.activeElement)); k++) {
            await page.keyboard.press("Tab");
          }
          await expect(openers.nth(i)).toBeFocused();
          expect(await behindBar(openers.nth(i)), `row ${i + 1}`).toBeLessThanOrEqual(0.5);
        }
        await me.context.close();
      });

      test(`a new item of a ${household ? "household" : "own"} list is at the end, scrolled into view`, async ({ browser, baseURL }) => {
        const me = await openUser(browser, baseURL!, locale, d.me);
        const { page } = me;
        const id = household ? await makeHouseholdList(me, d.list, many) : await makeList(me, d.list, many);
        await page.goto(`/${household ? "household/" : ""}lists/${id}`, { waitUntil: "networkidle" });
        const rows = main(page).getByRole("list").getByRole("listitem");
        await expect(rows.last()).not.toBeInViewport();
        for (const name of ["first new", "second new"]) {
          await addField(page).fill(name);
          await addField(page).press("Enter");
          await expect(rows.last()).toContainText(name);
          await expect(rows.last()).toBeInViewport({ ratio: 0.99 });
          await expect.poll(() => behindBar(rows.last())).toBeLessThanOrEqual(0.5);
          await expect(addField(page)).toBeFocused();
        }
        await me.context.close();
      });
    }

    test("Send list is in the bar once there are items, and leads to the send page", async ({ browser, baseURL }) => {
      const me = await openUser(browser, baseURL!, locale, d.me);
      const id = await makeList(me, d.list);
      await me.page.goto(`/lists/${id}`, { waitUntil: "networkidle" });
      await expect(link(bar(me.page), t.send)).toHaveCount(0);
      await addItem(me.page, locale, d.item);
      await link(bar(me.page), t.send).click();
      await expect(me.page).toHaveURL(`${baseURL}/lists/${id}/send`);
      await expect(heading(me.page)).toHaveText(s.title);
      await expect(main(me.page)).toContainText(formatCount(locale, 1, t.itemCount));
      await me.context.close();
    });

    test("the send page: no one, one person, and more", async ({ browser, baseURL }) => {
      const me = await openUser(browser, baseURL!, locale, d.me);
      const { page } = me;
      const id = await makeList(me, d.list, [d.item]);
      await page.goto(`/lists/${id}/send`, { waitUntil: "networkidle" });
      await expect(main(page).getByRole("heading", { name: s.noContactsTitle })).toBeVisible();
      await expect(link(main(page), d.m.contacts.add)).toHaveAttribute("href", "/contacts");
      await expect(main(page).getByRole("checkbox")).toHaveCount(0);
      await expectFits(page);

      // The only contact is ticked, and named on the button.
      const a = await createSession(d.a);
      await befriend(me.userId, a.userId);
      await page.reload({ waitUntil: "networkidle" });
      const boxes = main(page).getByRole("checkbox");
      await expect(boxes).toHaveCount(1);
      await expect(boxes).toBeChecked();
      await expect(sendButton(page)).toHaveText(s.sendTo.replace("%", d.a));
      await expect(link(main(page), s.addPerson)).toHaveAttribute("href", "/contacts");
      await expectFits(page);
      await boxes.uncheck();
      await expect(sendButton(page)).toHaveText(t.send);

      // With more, nobody is ticked.
      const b = await createSession(d.b);
      await befriend(me.userId, b.userId);
      await page.reload({ waitUntil: "networkidle" });
      await expect(boxes).toHaveCount(2);
      for (const box of await boxes.all()) await expect(box).not.toBeChecked();
      await expect(sendButton(page)).toHaveText(t.send);
      await boxes.first().check();
      await expect(sendButton(page)).toHaveText(s.sendTo.replace("%", d.a));
      await boxes.nth(1).check();
      await expect(sendButton(page)).toHaveText(formatCount(locale, 2, s.sendToMany));
      await expectFits(page);

      await sendButton(page).click();
      await expectSent(page, a.userId, b.userId);
      await expect(heading(page)).toHaveText(s.after.title);
      await expect(main(page).getByRole("heading", { level: 2 })).toHaveText(formatCount(locale, 2, s.after.many));
      await expect(main(page)).toContainText(s.after.textMany);
      await expect(link(main(page), s.after.follow)).toHaveCount(0);
      await expect(page.getByRole("navigation")).toBeVisible();
      await expectFits(page);
      await link(main(page), s.after.back).click();
      await expect(page).toHaveURL(`${baseURL}/`);
      await me.context.close();
    });

    test("Follow the list leads to the newest one sent to that person", async ({ browser, baseURL }) => {
      const me = await openUser(browser, baseURL!, locale, d.me);
      const { page } = me;
      const a = await createSession(d.a);
      await befriend(me.userId, a.userId);
      const older = await makeList(me, "Older", [d.item]);
      const newer = await makeList(me, d.list, [d.item]);
      for (const id of [older, newer]) {
        await page.goto(`/lists/${id}/send`, { waitUntil: "networkidle" });
        await sendButton(page).click();
        await expectSent(page, a.userId);
      }
      await expect(main(page).getByRole("heading", { level: 2 })).toHaveText(s.after.one.replace("%", d.a));
      await expect(main(page)).toContainText(s.after.textOne);
      await expectFits(page);
      const [{ id }] = await query<{ id: string }>(
        'SELECT id FROM "SentList" WHERE "senderId" = $1 ORDER BY "createdAt" DESC LIMIT 1',
        [me.userId],
      );
      await expect(link(main(page), s.after.follow)).toHaveAttribute("href", `/sent/${id}`);
      await link(main(page), s.after.follow).click();
      await expect(page).toHaveURL(`${baseURL}/sent/${id}`);
      await expect(heading(page)).toHaveText(d.list);
      await me.context.close();
    });

    test("a forged ?to= names nobody and links to nothing", async ({ browser, baseURL }) => {
      const me = await openUser(browser, baseURL!, locale, d.me);
      const { page } = me;
      const friend = await createSession("Friend Name");
      await befriend(me.userId, friend.userId);
      // Someone else, their contact, and a list between the two.
      const secret = await createSession("Secret Person");
      const theirFriend = await createSession("Secret Other");
      await befriend(secret.userId, theirFriend.userId);
      const sentId = randomUUID();
      await query('INSERT INTO "SentList" (id, "senderId", "recipientId", name) VALUES ($1, $2, $3, $4)', [sentId, secret.userId, theirFriend.userId, "Secret list"]);

      for (const search of [
        "",
        `?to=${secret.userId}`,
        `?to=${theirFriend.userId}`,
        `?to=${friend.userId}&to=${secret.userId}`,
        `?to=${me.userId}`,
        `?to=${randomUUID()}`,
        "?to=nonsense&to=__proto__",
        "?to=",
      ]) {
        const response = await page.goto(`/sent/done${search}`);
        expect(response?.status(), search).toBe(200);
        await expect(main(page).getByRole("heading", { level: 2 }), search).toHaveText(s.after.unknown);
        await expect(main(page).locator('a[href^="/sent/"]'), search).toHaveCount(0);
        const html = await page.content();
        for (const text of ["Secret Person", "Secret Other", "Secret list", "Friend Name", sentId]) {
          expect(html, `${search} ${text}`).not.toContain(text);
        }
      }
      // A contact with nothing sent to them: named, but with nothing to follow.
      await page.goto(`/sent/done?to=${friend.userId}&to=${friend.userId}`);
      await expect(main(page).getByRole("heading", { level: 2 })).toHaveText(s.after.one.replace("%", "Friend Name"));
      await expect(link(main(page), s.after.follow)).toHaveCount(0);

      await me.context.clearCookies({ name: "session" });
      await page.goto(`/sent/done?to=${friend.userId}`);
      await expect(page).toHaveURL(`${baseURL}/sign-in`);
      await expect(page.locator("body")).not.toContainText("Friend Name");
      await me.context.close();
    });

    test("without JavaScript the only contact is ticked and Send list sends", async ({ browser, baseURL }) => {
      const me = await openUser(browser, baseURL!, locale, d.me, false);
      const { page } = me;
      const a = await createSession(d.a);
      await befriend(me.userId, a.userId);
      const id = await makeList(me, d.list, [d.item]);
      await page.goto(`/lists/${id}/send`);
      await expect(main(page).getByRole("checkbox")).toBeChecked();
      await expect(sendButton(page)).toHaveText(t.send);
      await sendButton(page).click();
      await expectSent(page, a.userId);
      await expect(main(page).getByRole("heading", { level: 2 })).toHaveText(s.after.one.replace("%", d.a));
      await expect(link(main(page), s.after.follow)).toBeVisible();
      await me.context.close();
    });

    test("without JavaScript the keyboard's focus in a sheet is never behind the bar", async ({ browser, baseURL }) => {
      const me = await openUser(browser, baseURL!, locale, d.me, false);
      const { page } = me;
      const id = await makeList(me, d.list, [d.item, "Eggs"]);
      const [{ id: item }] = await query<{ id: string }>(
        'SELECT id FROM "ListItem" WHERE "listId" = $1 ORDER BY "createdAt" LIMIT 1',
        [id],
      );
      await page.goto(`/lists/${id}?sheet=${item}`);
      const controls = sheet(page).locator("input:not([type=hidden]), select, button:visible");
      await controls.first().focus();
      for (let i = 0; i < (await controls.count()); i++) {
        if (i) await page.keyboard.press("Tab");
        await expect(controls.nth(i)).toBeFocused();
        const html = await controls.nth(i).evaluate((node) => node.outerHTML.slice(0, 80));
        expect.soft(await behindBar(controls.nth(i)), html).toBeLessThanOrEqual(0.5);
      }
      await me.context.close();
    });

    test("with 200% text and long names everything fits 320px", async ({ browser, baseURL }) => {
      const me = await openUser(browser, baseURL!, locale, d.me);
      const { page } = me;
      const a = await createSession(d.a);
      await befriend(me.userId, a.userId);
      const id = await makeList(me, d.list, ["one", d.item], d.note);
      const shared = await makeHouseholdList(me, d.list, ["one", d.item]);
      await largeText(page);

      for (const path of [`/lists/${id}`, `/household/lists/${shared}`]) {
        await page.goto(path, { waitUntil: "networkidle" });
        await expect(page.locator("html")).toHaveCSS("font-size", "32px");
        // The bar would leave little room: it scrolls with the page.
        await expect(bar(page)).toHaveCSS("position", "static");
        await expectFits(page);
        await toEnd(page);
        await expect(addField(page)).toBeInViewport();

        const opener = main(page).locator('button[id^="open-"]').last();
        await opener.click();
        await expectSheetFits(page);
        await page.keyboard.press("Escape");
        await expect(opener).toBeFocused();

        await openListOptions(page, locale);
        await expectSheetFits(page);
        for (const [open, back] of [[t.rename, d.m.cancel], [t.delete, t.no]]) {
          await button(sheet(page), open).click();
          await expectSheetFits(page);
          await button(sheet(page), back).click();
          await expect(sheet(page)).toHaveCount(0);
          await openListOptions(page, locale);
        }
        await page.keyboard.press("Escape");
      }

      await page.goto(`/lists/${id}/send`, { waitUntil: "networkidle" });
      await expectFits(page);
      await sendButton(page).click();
      await expectSent(page, a.userId);
      await expectFits(page);
      await me.context.close();
    });

    test("at normal size the long names fit too, in rows and sheets", async ({ browser, baseURL }) => {
      const me = await openUser(browser, baseURL!, locale, d.me);
      const { page } = me;
      const id = await makeList(me, d.list, [d.item], d.note);
      await page.goto(`/lists/${id}`, { waitUntil: "networkidle" });
      await expectFits(page);
      await itemRows(page).first().click();
      await expectSheetFits(page);
      await page.keyboard.press("Escape");
      await openListOptions(page, locale);
      await expectSheetFits(page);
      await me.context.close();
    });
  });
}
