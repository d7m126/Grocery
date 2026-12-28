import { expect, test, type Browser, type Locator, type Page, type Route } from "@playwright/test";
import { randomUUID } from "node:crypto";

import { ar } from "../src/i18n/messages/ar";
import { en } from "../src/i18n/messages/en";
import { formatCount } from "../src/lists/format";
import { expectSent, lowContrastTexts, query, sendButton, setLocale, signIn, type Locale } from "./helpers";

// Long names without spaces are the worst case for a narrow screen.
const data = {
  en: {
    m: en, foreign: /\p{Script=Arabic}/u, other: "العربية",
    a: "Sara", b: "Omar", c: "Lina", list: "L".repeat(60), item: "B".repeat(80), note: "C".repeat(200),
    amount: "1.5 litres", date: "1 Apr 2026", two: "2 items",
  },
  ar: {
    m: ar, foreign: /\p{Script=Latin}/u, other: "English",
    a: "سارة", b: "عمر", c: "لينا", list: "م".repeat(60), item: "ح".repeat(80), note: "ن".repeat(200),
    amount: "١٫٥ لتر", date: "٠١‏/٠٤‏/٢٠٢٦", two: "غرضان",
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

const befriend = (one: User, other: User) =>
  query('INSERT INTO "Contact" ("userAId", "userBId") VALUES ($1, $2)', [one.userId, other.userId].sort());

async function makeList(owner: User, name: string, items: [string, string | null, string | null, string | null][]) {
  const id = randomUUID();
  await query('INSERT INTO "GroceryList" (id, "ownerId", name, "updatedAt") VALUES ($1, $2, $3, now())', [id, owner.userId, name]);
  for (const [item, quantity, unit, note] of items) {
    await query(
      `INSERT INTO "ListItem" (id, "listId", name, quantity, unit, note, "createdAt")
       VALUES ($1, $2, $3, $4, $5, $6, clock_timestamp())`,
      [randomUUID(), id, item, quantity, unit, note],
    );
  }
  return id;
}

const sentRows = (sender: User) =>
  query<{ id: string; status: string }>('SELECT id, status FROM "SentList" WHERE "senderId" = $1 ORDER BY "createdAt"', [sender.userId]);

const main = (page: Page) => page.getByRole("main");
const button = (scope: Page | Locator, name: string) => scope.getByRole("button", { name, exact: true });
const link = (scope: Page | Locator, name: string) => scope.getByRole("link", { name, exact: true });
const summary = (page: Page, name: string) => page.locator("summary").getByText(name, { exact: true });
const status = (page: Page) => main(page).getByRole("status");
const alert = (page: Page) => main(page).getByRole("alert");
const tick = (page: Page, name: string) => main(page).getByRole("checkbox", { name: new RegExp(name) });
const cards = (page: Page) => main(page).getByRole("listitem").filter({ has: page.locator('a[href*="/inbox/list/"], a[href^="/sent/"]') });
const currentTab = (page: Page) => page.getByRole("navigation").locator("[aria-current]");

async function expectLayout(page: Page, locale: Locale) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  expect(await lowContrastTexts(page)).toEqual([]);
  await expect(page.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
  const visible = await page.locator("body").innerText();
  expect(visible.replace(data[locale].other, "")).not.toMatch(data[locale].foreign);
  // A checkbox is reached through the label around it.
  const controls = page.locator("main :is(button, summary, a, label)");
  for (const control of await controls.all()) {
    if (!(await control.isVisible())) continue;
    const box = (await control.boundingBox())!;
    const what = await control.innerText();
    expect(box.height, what).toBeGreaterThanOrEqual(44);
    expect(box.width, what).toBeGreaterThanOrEqual(44);
  }
}

for (const locale of ["en", "ar"] as const) {
  const d = data[locale];
  const t = d.m.sending;

  test.describe(`sending a list in ${locale}`, () => {
    test("three users send, accept, decline and remove", async ({ browser, baseURL }) => {
      const a = await openUser(browser, baseURL!, locale, d.a);
      const b = await openUser(browser, baseURL!, locale, d.b);
      const c = await openUser(browser, baseURL!, locale, d.c);
      const listId = await makeList(a, d.list, [
        [d.item, "1.5", "litre", d.note],
        [d.item, null, null, null],
      ]);

      // Nobody to send to yet.
      await a.page.goto(`/lists/${listId}`);
      await link(main(a.page), d.m.lists.send).click();
      await expect(main(a.page).getByText(t.noContacts)).toBeVisible();
      await expect(link(main(a.page), d.m.contacts.add)).toHaveAttribute("href", "/contacts");
      await expectLayout(a.page, locale);

      await befriend(a, b);
      await befriend(a, c);
      await a.page.reload();
      // The bar of the page takes the place of the tabs.
      await expect(a.page.getByRole("navigation")).toBeHidden();
      await expect(sendButton(a.page)).toHaveText(d.m.lists.send);
      await sendButton(a.page).click();
      await expect(alert(a.page)).toHaveText(t.errors.noRecipients);
      await expect(alert(a.page)).toBeFocused();
      await expect(main(a.page).getByRole("group")).toHaveAccessibleDescription(t.errors.noRecipients);
      await expectLayout(a.page, locale);

      await tick(a.page, d.b).check();
      await tick(a.page, d.c).check();
      await sendButton(a.page).click();
      await expectSent(a.page, b.userId, c.userId);
      await expect(a.page.getByRole("heading", { level: 1 })).toHaveText(t.after.title);
      await expectLayout(a.page, locale);
      await link(main(a.page), t.after.back).click();
      await expect(a.page).toHaveURL(`${baseURL}/`);
      await expect(cards(a.page)).toHaveCount(2);
      for (const card of await cards(a.page).all()) await expect(card).toContainText(t.waitingForAnswer);
      await expect(currentTab(a.page)).toHaveText(d.m.lists.title);
      await expect(currentTab(a.page)).toHaveAttribute("aria-current", "page");
      await expectLayout(a.page, locale);

      // A date near midnight UTC is the next day in Saudi Arabia.
      await query(`UPDATE "SentList" SET "createdAt" = '2026-03-31T22:30:00Z' WHERE "senderId" = $1`, [a.userId]);

      // The received list: nothing about the other recipient.
      await b.page.goto("/");
      await expect(cards(b.page)).toHaveCount(1);
      for (const text of [d.list, d.a, d.two]) await expect(cards(b.page)).toContainText(text);
      expect(await b.page.content()).not.toContain(d.c);
      expect(await b.page.content()).not.toContain(c.userId);
      await expectLayout(b.page, locale);
      await cards(b.page).getByRole("link").click();
      await expect(b.page.getByRole("heading", { level: 1 })).toHaveText(d.list);
      await expect(main(b.page)).toContainText(d.date);
      await expect(main(b.page)).toContainText(t.status.waiting);
      await expect(main(b.page)).toContainText(d.amount);
      await expect(main(b.page)).toContainText(d.note);
      await expect(main(b.page).getByRole("textbox")).toHaveCount(0);
      expect(await b.page.content()).not.toContain(d.c);
      // The tab also shows how many lists wait for an answer.
      const waiting = formatCount(locale, 1, d.m.badges.inbox);
      await expect(currentTab(b.page)).toContainText(d.m.lists.title);
      await expect(currentTab(b.page)).toHaveAccessibleName(`${d.m.lists.title}${locale === "ar" ? "،" : ","} ${waiting}`);
      await expectLayout(b.page, locale);

      await button(b.page, t.accept).click();
      await expect(status(b.page)).toHaveText(t.done.accepted);
      await expect(status(b.page)).toBeFocused();
      await expect(button(b.page, t.decline)).toHaveCount(0);
      await expect(currentTab(b.page)).toHaveText(d.m.lists.title);
      await expectLayout(b.page, locale);

      await c.page.goto("/");
      await cards(c.page).getByRole("link").click();
      await button(c.page, t.decline).click();
      await expect(status(c.page)).toHaveText(t.done.declined);
      await expect(c.page).toHaveURL(`${baseURL}/?note=declined`);
      await expect(main(c.page).getByText(d.m.lists.emptyTitle)).toBeVisible();

      // The declined one is in both Histories, the accepted one on the Lists page.
      await a.page.goto("/");
      await expect(cards(a.page)).toHaveCount(1);
      await expect(cards(a.page)).toContainText(d.b);
      await a.page.goto("/sent");
      await expect(cards(a.page)).toHaveCount(1);
      for (const text of [d.c, d.date, t.status.declined]) await expect(cards(a.page)).toContainText(text);
      await expectLayout(a.page, locale);
      await c.page.goto("/inbox");
      for (const text of [d.a, d.date, t.status.declined]) await expect(cards(c.page)).toContainText(text);
      await expectLayout(c.page, locale);

      // The sender removes each from their own view, and is back where it was.
      for (const [from, who, to] of [["/sent", d.c, "/sent"], ["/", d.b, "/"]]) {
        await a.page.goto(from);
        await cards(a.page).filter({ hasText: who }).getByRole("link").click();
        await expect(button(a.page, t.cancel)).toHaveCount(0);
        await expect(currentTab(a.page)).toHaveText(d.m.lists.title);
        await summary(a.page, t.remove).click();
        await expect(main(a.page).getByText(t.removeSentQuestion)).toBeVisible();
        await expectLayout(a.page, locale);
        await button(a.page, t.removeConfirm).click();
        await expect(a.page).toHaveURL(`${baseURL}${to}?note=removed`);
        await expect(status(a.page)).toHaveText(t.done.removed);
        await expect(cards(a.page)).toHaveCount(0);
      }
      await a.page.goto("/sent");
      await expect(main(a.page).getByText(t.sentEmptyTitle)).toBeVisible();
      await expectLayout(a.page, locale);
      expect(await sentRows(a)).toHaveLength(2);

      // Both are still the recipients', until they remove them.
      for (const [user, from, to] of [[b, "/", "/"], [c, "/inbox", "/inbox"]] as const) {
        await user.page.goto(from);
        await cards(user.page).getByRole("link").click();
        await summary(user.page, t.remove).click();
        await expect(main(user.page).getByText(t.removeReceivedQuestion)).toBeVisible();
        await button(user.page, t.removeConfirm).click();
        await expect(user.page).toHaveURL(`${baseURL}${to}?note=removed`);
        await expect(status(user.page)).toHaveText(t.done.removed);
      }
      expect(await sentRows(a)).toEqual([]);

      for (const user of [a, b, c]) await user.context.close();
    });

    test("cancelling, a stale page and other people's addresses", async ({ browser, baseURL }) => {
      const a = await openUser(browser, baseURL!, locale, d.a);
      const b = await openUser(browser, baseURL!, locale, d.b);
      const stranger = await openUser(browser, baseURL!, locale, d.c);
      await befriend(a, b);
      const listId = await makeList(a, d.list, [[d.item, null, null, null]]);

      await a.page.goto(`/lists/${listId}/send`);
      await tick(a.page, d.b).check();
      await sendButton(a.page).click();
      await expectSent(a.page, b.userId);
      const [{ id }] = await sentRows(a);
      await b.page.goto(`/inbox/list/${id}`);

      const texts = [];
      for (const path of [`/inbox/list/${id}`, `/sent/${id}`, `/inbox/list/${randomUUID()}`, "/sent/nonsense", `/lists/${listId}/send`]) {
        await stranger.page.goto(path);
        await expect(stranger.page.getByRole("heading", { level: 1 })).toHaveText(d.m.notFound.title);
        texts.push(await main(stranger.page).innerText());
      }
      expect(new Set(texts).size).toBe(1);

      await link(main(a.page), t.after.back).click();
      await cards(a.page).getByRole("link").click();
      await button(a.page, t.cancel).click();
      await expect(status(a.page)).toHaveText(t.done.cancelled);
      await expect(a.page).toHaveURL(`${baseURL}/?note=cancelled`);
      await expect(cards(a.page)).toHaveCount(0);

      await button(b.page, t.accept).click();
      await expect(status(b.page)).toHaveText(t.done.gone);
      await expect(b.page).toHaveURL(`${baseURL}/?note=gone`);
      await expect(main(b.page).getByText(d.m.lists.emptyTitle)).toBeVisible();
      await expectLayout(b.page, locale);
      for (const user of [a, b, stranger]) await user.context.close();
    });

    test("an error names the person, and a double click sends once", async ({ browser, baseURL }) => {
      const a = await openUser(browser, baseURL!, locale, d.a);
      const b = await openUser(browser, baseURL!, locale, d.b);
      await befriend(a, b);
      const listId = await makeList(a, d.list, [[d.item, null, null, null]]);

      await a.page.goto(`/lists/${listId}/send`);
      await tick(a.page, d.b).check();
      await sendButton(a.page).dblclick();
      await expectSent(a.page, b.userId);
      await a.page.waitForLoadState("networkidle");
      expect(await sentRows(a)).toHaveLength(1);

      for (let i = 0; i < 9; i++) {
        await query(
          `INSERT INTO "SentList" (id, "senderId", "recipientId", name) VALUES ($1, $2, $3, 'x')`,
          [randomUUID(), a.userId, b.userId],
        );
      }
      await a.page.goto(`/lists/${listId}/send`);
      // The only contact is ticked already.
      await expect(tick(a.page, d.b)).toBeChecked();
      await sendButton(a.page).click();
      await expect(alert(a.page)).toHaveText(`${t.errors.waitingLimit} ${d.b}`);
      await expect(alert(a.page)).toBeFocused();
      await expect(tick(a.page, d.b)).toBeChecked();
      expect(await sentRows(a)).toHaveLength(10);
      await expectLayout(a.page, locale);
      for (const user of [a, b]) await user.context.close();
    });

    test("works without JavaScript", async ({ browser, baseURL }) => {
      const a = await openUser(browser, baseURL!, locale, d.a, false);
      const b = await openUser(browser, baseURL!, locale, d.b, false);
      await befriend(a, b);
      const listId = await makeList(a, d.list, [[d.item, null, null, null]]);

      await a.page.goto(`/lists/${listId}`);
      await link(main(a.page), d.m.lists.send).click();
      // The only contact is ticked, without JavaScript too.
      await expect(tick(a.page, d.b)).toBeChecked();
      await tick(a.page, d.b).uncheck();
      await sendButton(a.page).click();
      await expect(alert(a.page)).toHaveText(t.errors.noRecipients);

      // A page reached by a link, so that Back does not return to a posted one.
      await a.page.goto(`/lists/${listId}/send`);
      await tick(a.page, d.b).check();
      await sendButton(a.page).click();
      await expectSent(a.page, b.userId);
      await expect(main(a.page)).toContainText(t.after.textOne);

      // Back, then sending again on purpose.
      await a.page.goBack();
      await tick(a.page, d.b).check();
      await sendButton(a.page).click();
      await expectSent(a.page, b.userId);
      expect(await sentRows(a)).toHaveLength(2);

      await b.page.goto("/");
      await cards(b.page).first().getByRole("link").click();
      await button(b.page, t.accept).click();
      await expect(status(b.page)).toHaveText(t.done.accepted);
      await summary(b.page, t.remove).click();
      await button(b.page, t.removeConfirm).click();
      await expect(status(b.page)).toHaveText(t.done.removed);
      await b.page.goto("/");
      await cards(b.page).getByRole("link").click();
      await button(b.page, t.decline).click();
      await expect(status(b.page)).toHaveText(t.done.declined);

      // The one they accepted is still under way for the sender.
      await a.page.goto("/");
      await expect(cards(a.page)).toHaveCount(1);
      await a.page.goto("/sent");
      await expect(cards(a.page)).toHaveCount(1);
      await expect(cards(a.page)).toContainText(t.status.declined);
      for (const user of [a, b]) await user.context.close();
    });

    test("Back after sending allows sending the same list again", async ({ browser, baseURL }) => {
      const a = await openUser(browser, baseURL!, locale, d.a);
      const b = await openUser(browser, baseURL!, locale, d.b);
      await befriend(a, b);
      const listId = await makeList(a, d.list, [[d.item, null, null, null]]);

      await a.page.goto(`/lists/${listId}`);
      await link(main(a.page), d.m.lists.send).click();
      for (const count of [1, 2, 3]) {
        await tick(a.page, d.b).check();
        await sendButton(a.page).click();
        await expectSent(a.page, b.userId);
        await expect.poll(async () => (await sentRows(a)).length).toBe(count);
        await a.page.goBack();
        await expect(a.page).toHaveURL(`${baseURL}/lists/${listId}/send`);
        await expect(sendButton(a.page)).toBeEnabled();
      }
      for (const user of [a, b]) await user.context.close();
    });

    test("an outdated page asks to reload", async ({ browser, baseURL }) => {
      const a = await openUser(browser, baseURL!, locale, d.a);
      const b = await openUser(browser, baseURL!, locale, d.b);
      await befriend(a, b);
      const listId = await makeList(a, d.list, [[d.item, null, null, null]]);
      // As after a deployment: the page calls an action the server no longer has.
      const outdate = (page: Page) =>
        page.route("**/*", (route) => {
          const headers = route.request().headers();
          if (!headers["next-action"]) return route.fallback();
          return route.fallback({ headers: { ...headers, "next-action": "0".repeat(headers["next-action"].length) } });
        });

      await a.page.goto(`/lists/${listId}/send`);
      await tick(a.page, d.b).check();
      await outdate(a.page);
      await sendButton(a.page).click();
      await expect(alert(a.page)).toHaveText(t.errors.reload);
      await expect(alert(a.page)).toBeFocused();
      await expect(tick(a.page, d.b)).toBeChecked();
      expect(await sentRows(a)).toEqual([]);
      await expectLayout(a.page, locale);

      await a.page.unrouteAll({ behavior: "wait" });
      await a.page.reload();
      await tick(a.page, d.b).check();
      await sendButton(a.page).click();
      await expectSent(a.page, b.userId);
      const [{ id }] = await sentRows(a);

      await b.page.goto(`/inbox/list/${id}`);
      await outdate(b.page);
      await button(b.page, t.accept).click();
      await expect(alert(b.page)).toHaveText(t.errors.reload);
      await expect(alert(b.page)).toBeFocused();
      expect(await sentRows(a)).toEqual([{ id, status: "waiting" }]);
      await expectLayout(b.page, locale);
      for (const user of [a, b]) await user.context.close();
    });
  });
}

test("the send page waits for items that are still being saved", async ({ browser, baseURL }) => {
  const a = await openUser(browser, baseURL!, "en", "Sara");
  const b = await openUser(browser, baseURL!, "en", "Omar");
  await befriend(a, b);
  const listId = await makeList(a, "Weekly", [["Milk", null, null, null]]);
  await a.page.goto(`/lists/${listId}`);

  const held: Route[] = [];
  await a.page.route("**/*", (route) =>
    // Only the first action, the add, is held.
    route.request().headers()["next-action"] && !held.length ? void held.push(route) : route.fallback(),
  );
  const name = a.page.locator("#add-name");
  await name.fill("Eggs");
  await name.press("Enter");
  await expect.poll(() => held.length).toBe(1);
  await link(main(a.page), en.lists.send).click();
  await expect(a.page).toHaveURL(`${baseURL}/lists/${listId}/send`);
  await expect(status(a.page)).toHaveText(en.sending.saving);
  await expect(sendButton(a.page)).toBeDisabled();

  await held[0].continue();
  await expect(sendButton(a.page)).toBeEnabled();
  await tick(a.page, "Omar").check();
  await sendButton(a.page).click();
  await expectSent(a.page, b.userId);
  const [card] = await query<{ count: string }>(
    'SELECT count(*) FROM "SentItem" i JOIN "SentList" l ON l.id = i."sentListId" WHERE l."senderId" = $1',
    [a.userId],
  );
  expect(card.count).toBe("2");
  for (const user of [a, b]) await user.context.close();
});

/** Makes the next server action fail in the browser, before or after the server does it. */
async function failNextAction(page: Page, when: "before the server" | "losing the response") {
  const seen = { failed: false };
  await page.route("**/*", async (route) => {
    if (seen.failed || !route.request().headers()["next-action"]) return route.fallback();
    seen.failed = true;
    if (when === "losing the response") await route.fetch({ maxRedirects: 0 });
    await route.abort("connectionreset");
  });
  return seen;
}

const recipients = async (sender: User) =>
  (
    await query<{ recipientId: string }>('SELECT "recipientId" FROM "SentList" WHERE "senderId" = $1', [sender.userId])
  )
    .map((row) => row.recipientId)
    .sort();

async function readyToSend(browser: Browser, baseURL: string) {
  const a = await openUser(browser, baseURL, "en", "Sara");
  const b = await openUser(browser, baseURL, "en", "Omar");
  const c = await openUser(browser, baseURL, "en", "Lina");
  await befriend(a, b);
  await befriend(a, c);
  const listId = await makeList(a, "Weekly", [["Milk", null, null, null]]);
  await a.page.goto(`/lists/${listId}/send`);
  return { a, b, c, listId, close: () => Promise.all([a, b, c].map((user) => user.context.close())) };
}

for (const when of ["before the server", "losing the response"] as const) {
  test(`a send that fails ${when} keeps the ticks, and a retry gives one copy`, async ({ browser, baseURL }) => {
    const { a, b, listId, close } = await readyToSend(browser, baseURL!);
    await tick(a.page, "Omar").check();
    const request = await failNextAction(a.page, when);
    await sendButton(a.page).click();
    await expect(alert(a.page)).toHaveText(en.sending.errors.unavailable);
    await expect(alert(a.page)).toBeFocused();
    expect(request.failed).toBe(true);
    await expect(a.page).toHaveURL(`${baseURL}/lists/${listId}/send`);
    await expect(tick(a.page, "Omar")).toBeChecked();
    await expect(tick(a.page, "Lina")).not.toBeChecked();
    expect(await recipients(a)).toEqual(when === "losing the response" ? [b.userId] : []);

    await sendButton(a.page).click();
    await expectSent(a.page, b.userId);
    expect(await recipients(a)).toEqual([b.userId]);
    await close();
  });
}

test("adding a recipient after a lost response gives one copy each", async ({ browser, baseURL }) => {
  const { a, b, c, close } = await readyToSend(browser, baseURL!);
  await tick(a.page, "Omar").check();
  await failNextAction(a.page, "losing the response");
  await sendButton(a.page).click();
  await expect(alert(a.page)).toHaveText(en.sending.errors.unavailable);
  expect(await recipients(a)).toEqual([b.userId]);

  await tick(a.page, "Lina").check();
  await sendButton(a.page).click();
  await expectSent(a.page, b.userId, c.userId);
  expect(await recipients(a)).toEqual([b.userId, c.userId].sort());
  await close();
});

test("a contact removed meanwhile goes from the choices, and the rest can be sent", async ({ browser, baseURL }) => {
  const { a, b, c, listId, close } = await readyToSend(browser, baseURL!);
  await tick(a.page, "Omar").check();
  await tick(a.page, "Lina").check();
  await query('DELETE FROM "Contact" WHERE "userAId" = $1 AND "userBId" = $2', [a.userId, c.userId].sort());
  await sendButton(a.page).click();
  await expect(alert(a.page)).toHaveText(en.sending.errors.notContact);
  await expect(tick(a.page, "Lina")).toHaveCount(0);
  await expect(alert(a.page)).toBeVisible();
  await expect(tick(a.page, "Omar")).toBeChecked();
  await expect(a.page).toHaveURL(`${baseURL}/lists/${listId}/send`);
  expect(await recipients(a)).toEqual([]);

  await sendButton(a.page).click();
  await expectSent(a.page, b.userId);
  expect(await recipients(a)).toEqual([b.userId]);
  await close();
});

test("removing the only contact meanwhile says so, with the error", async ({ browser, baseURL }) => {
  const a = await openUser(browser, baseURL!, "en", "Sara");
  const b = await openUser(browser, baseURL!, "en", "Omar");
  await befriend(a, b);
  const listId = await makeList(a, "Weekly", [["Milk", null, null, null]]);
  await a.page.goto(`/lists/${listId}/send`);
  await tick(a.page, "Omar").check();
  await query('DELETE FROM "Contact" WHERE "userAId" = $1 OR "userBId" = $1', [a.userId]);
  await sendButton(a.page).click();

  await expect(alert(a.page)).toHaveText(en.sending.errors.notContact);
  await expect(alert(a.page)).toBeFocused();
  await expect(main(a.page).getByText(en.sending.noContacts)).toBeVisible();
  await expect(link(main(a.page), en.contacts.add)).toHaveAttribute("href", "/contacts");
  await expect(main(a.page).getByRole("checkbox")).toHaveCount(0);
  await expect(sendButton(a.page)).toHaveCount(0);
  await expect(a.page).toHaveURL(`${baseURL}/lists/${listId}/send`);
  expect(await sentRows(a)).toEqual([]);
  for (const user of [a, b]) await user.context.close();
});

test("a failed Accept or Cancel shows the error by the buttons and can be repeated", async ({ browser, baseURL }) => {
  const { a, b, c, close } = await readyToSend(browser, baseURL!);
  await tick(a.page, "Omar").check();
  await tick(a.page, "Lina").check();
  await sendButton(a.page).click();
  await expectSent(a.page, b.userId, c.userId);
  const rows = () =>
    query<{ id: string; status: string }>(
      'SELECT id, status FROM "SentList" WHERE "senderId" = $1 AND "recipientId" = $2',
      [a.userId, b.userId],
    );
  const [{ id }] = await rows();

  // Twice over, as a second failure has to be announced again.
  async function fails(page: Page, name: string) {
    for (let i = 0; i < 2; i++) {
      const request = await failNextAction(page, "before the server");
      await button(page, name).click();
      await expect.poll(() => request.failed).toBe(true);
      await expect(alert(page)).toHaveText(en.sending.errors.unavailable);
      await expect(alert(page)).toBeFocused();
      await expect(button(page, name)).toBeEnabled();
      // In the same block as the buttons.
      await expect(alert(page).locator("..").getByRole("button", { name, exact: true })).toBeVisible();
      await page.unrouteAll({ behavior: "wait" });
    }
    expect(await rows()).toEqual([{ id, status: "waiting" }]);
  }

  await b.page.goto(`/inbox/list/${id}`);
  await fails(b.page, en.sending.accept);
  await a.page.goto(`/sent/${id}`);
  await fails(a.page, en.sending.cancel);

  await button(a.page, en.sending.cancel).click();
  await expect(status(a.page)).toHaveText(en.sending.done.cancelled);
  expect(await rows()).toEqual([]);
  expect(await recipients(a)).toEqual([c.userId]);

  // Accept, repeated after a failure, on a list that is still waiting.
  const [{ id: other }] = await query<{ id: string }>('SELECT id FROM "SentList" WHERE "senderId" = $1', [a.userId]);
  await c.page.goto(`/inbox/list/${other}`);
  await failNextAction(c.page, "before the server");
  await button(c.page, en.sending.accept).click();
  await expect(alert(c.page)).toHaveText(en.sending.errors.unavailable);
  await button(c.page, en.sending.accept).click();
  await expect(status(c.page)).toHaveText(en.sending.done.accepted);
  await close();
});
