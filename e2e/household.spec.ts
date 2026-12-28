import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";

import { ar } from "../src/i18n/messages/ar";
import { en } from "../src/i18n/messages/en";
import {
  createList,
  editItem,
  isClippedAway,
  lowContrastTexts,
  openListOptions,
  query,
  removeItem,
  renameList,
  sheet,
  tapScrolled,
  setLocale,
  signIn,
  type Locale,
} from "./helpers";

// Long names without spaces are the worst case for a narrow screen.
const data = {
  en: {
    m: en, foreign: /\p{Script=Arabic}/u, other: "العربية", a: "Sara", b: "Omar",
    home: "H".repeat(60), list: "L".repeat(60), item: "B".repeat(80),
  },
  ar: {
    m: ar, foreign: /\p{Script=Latin}/u, other: "English", a: "سارة", b: "عمر",
    home: "ب".repeat(60), list: "م".repeat(60), item: "ح".repeat(80),
  },
};
const t = en.household;
// Longer than the 5 seconds between two questions to the server.
const SOON = { timeout: 9_000 };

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
const join = (user: User, household: string) =>
  query('INSERT INTO "HouseholdMember" ("userId", "householdId") VALUES ($1, $2)', [user.userId, household]);
const leaveInDatabase = (user: User) => query('DELETE FROM "HouseholdMember" WHERE "userId" = $1', [user.userId]);
const memberCount = async (household: string) =>
  (await query('SELECT 1 FROM "HouseholdMember" WHERE "householdId" = $1', [household])).length;
const itemNames = async (list: string) =>
  (await query<{ name: string }>('SELECT name FROM "ListItem" WHERE "listId" = $1 ORDER BY "createdAt"', [list])).map((r) => r.name);

async function addRow(list: string, name: string, mark: string | null = null) {
  const id = randomUUID();
  await query(
    'INSERT INTO "ListItem" (id, "listId", name, mark, "createdAt") VALUES ($1, $2, $3, $4, clock_timestamp())',
    [id, list, name, mark],
  );
  return id;
}

/** A household of two, the first its owner, with one list. */
async function setup(browser: Browser, baseURL: string, locale: Locale = "en", js = true) {
  const d = data[locale];
  const a = await openUser(browser, baseURL, locale, d.a, js);
  const b = await openUser(browser, baseURL, locale, d.b, js);
  await befriend(a, b);
  const household = randomUUID();
  await query('INSERT INTO "Household" (id, name) VALUES ($1, $2)', [household, d.home]);
  await join(a, household);
  await join(b, household);
  const list = randomUUID();
  await query('INSERT INTO "GroceryList" (id, "householdId", name, "updatedAt") VALUES ($1, $2, $3, now())', [list, household, d.list]);
  const close = () => Promise.all([a.context.close(), b.context.close()]);
  return { a, b, household, list, path: `/household/lists/${list}`, close, d };
}

const main = (page: Page) => page.getByRole("main");
const button = (scope: Page | Locator, name: string) => scope.getByRole("button", { name, exact: true });
const summary = (scope: Page | Locator, name: string) => scope.locator("summary").getByText(name, { exact: true });
const status = (page: Page) => main(page).getByRole("status");
const alert = (page: Page) => main(page).getByRole("alert");
const row = (page: Page, name: string) => main(page).getByRole("listitem").filter({ hasText: name });
const options = (page: Page, name: string, locale: Locale = "en") =>
  button(main(page), data[locale].m.lists.itemOptions.replace("%", name));
const field = (page: Page, name: string) => sheet(page).getByLabel(name, { exact: true });
const tick = (page: Page, name: string) => row(page, name).locator("button[aria-pressed]").first();

/** Until the page's scripts run, buttons send whole forms. */
const loaded = (page: Page) => page.waitForLoadState("networkidle");

async function expectLayout(page: Page, locale: Locale) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  expect(await lowContrastTexts(page)).toEqual([]);
  await expect(page.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
  const visible = await page.locator("body").innerText();
  expect(visible.replace(data[locale].other, "")).not.toMatch(data[locale].foreign);
  for (const control of await page.locator("main :is(button, summary, a, select, label:has(input[type=radio]), input:not([type=hidden]):not([type=radio]))").all()) {
    if (!(await control.isVisible()) || (await isClippedAway(control))) continue;
    const box = (await control.boundingBox())!;
    const what = await control.evaluate((node) => node.outerHTML.slice(0, 120));
    expect.soft(box.height, what).toBeGreaterThanOrEqual(44);
    expect.soft(box.width, what).toBeGreaterThanOrEqual(44);
  }
}

/** Everything the server sends to this page. */
function record(page: Page) {
  const bodies: Promise<string>[] = [];
  page.on("response", (response) => void bodies.push(response.text().catch(() => "")));
  return async () => (await Promise.all(bodies)).join("\n").replace(/[\s\u200e\u200f\u2066-\u2069-]/g, "");
}
const digits = (phone: string) => phone.slice(-9);

for (const locale of ["en", "ar"] as const) {
  const d = data[locale];
  const h = d.m.household;

  test.describe(`households in ${locale}`, () => {
    test("create, invite, accept, share, remove, at 320px and without phone numbers", async ({ browser, baseURL }) => {
      const a = await openUser(browser, baseURL!, locale, d.a);
      const b = await openUser(browser, baseURL!, locale, d.b);
      await befriend(a, b);
      const toMember = record(b.page);

      await a.page.goto("/household");
      await expectLayout(a.page, locale);
      await a.page.getByLabel(h.nameLabel).fill(d.home);
      await button(a.page, h.create).click();
      await expect(status(a.page)).toHaveText(h.done.created);
      await expect(status(a.page)).toBeFocused();
      await button(a.page, h.inviteButton).click();
      await expect(status(a.page)).toHaveText(h.done.invited);
      await expectLayout(a.page, locale);

      await b.page.goto("/household");
      await expect(main(b.page)).toContainText(d.home);
      await expect(main(b.page)).toContainText(d.a);
      await expectLayout(b.page, locale);
      // Invited only: neither number, and nothing but the name and who invited.
      expect(await toMember()).not.toContain(digits(a.phone));
      await button(b.page, h.accept).click();
      await expect(status(b.page)).toHaveText(h.done.accepted);
      await expectLayout(b.page, locale);
      // From here on they are a member: the owner gets their name only.
      const toOwner = record(a.page);

      // With a household, the new list can be for it. The long name fits.
      await b.page.goto("/lists/new");
      await expect(b.page.getByRole("radio")).toHaveCount(2);
      await expect(main(b.page)).toContainText(d.home);
      await expectLayout(b.page, locale);
      await createList(b.page, locale, d.list, true);
      await b.page.locator("#add-name").fill(d.item);
      await button(b.page, d.m.lists.add).click();
      await expect(row(b.page, d.item)).toHaveCount(1);
      await tick(b.page, d.item).click();
      await expect(tick(b.page, d.item)).toHaveAttribute("aria-pressed", "true");
      await summary(b.page, h.clear).click();
      await expectLayout(b.page, locale);

      await a.page.goto(b.page.url());
      await expect(tick(a.page, d.item)).toHaveAttribute("aria-pressed", "true");
      await expectLayout(a.page, locale);
      // Household lists are on the Lists page, not on the household's.
      await a.page.goto("/household");
      await expect(main(a.page)).toContainText(h.listsElsewhere);
      await expect(main(a.page)).not.toContainText(d.list);
      await summary(a.page, h.remove).click();
      await summary(a.page, h.leave).click();
      await expectLayout(a.page, locale);
      await b.page.goto("/household");
      await summary(b.page, h.leave).click();
      await expectLayout(b.page, locale);
      const lists = await b.context.newPage();
      await lists.setViewportSize({ width: 320, height: 640 });
      const toLists = record(lists);
      await lists.goto("/");
      await expect(main(lists)).toContainText(d.list);

      expect(await toOwner()).not.toContain(digits(b.phone));
      await button(a.page, h.removeConfirm).click();
      await expect(status(a.page)).toHaveText(h.done.removed);
      // The member's open page follows.
      await expect(main(b.page).getByRole("button", { name: h.create })).toBeVisible(SOON);
      await expect(main(lists)).not.toContainText(d.list, SOON);

      expect(await toMember()).not.toContain(digits(a.phone));
      // The recording does see what the pages hold.
      expect(await toOwner()).toContain(d.list);
      expect(await toMember()).toContain(d.a);
      expect(await toLists()).toContain(d.list);
      expect(await toLists()).not.toContain(digits(a.phone));
      await Promise.all([a.context.close(), b.context.close()]);
    });

    test("works without JavaScript", async ({ browser, baseURL }) => {
      const { a, b, household, list, path, close } = await setup(browser, baseURL!, locale, false);
      await addRow(list, "one");
      await b.page.goto(path);
      await b.page.locator("#add-name").fill("two");
      await button(b.page, d.m.lists.add).click();
      await expect(row(b.page, "two")).toHaveCount(1);
      await tick(b.page, "one").click();
      await expect(tick(b.page, "one")).toHaveAttribute("aria-pressed", "true");
      await summary(b.page, h.clear).click();
      await button(b.page, h.clearConfirm).click();
      await expect(status(b.page).filter({ hasText: h.done.cleared })).toBeVisible();
      expect(await itemNames(list)).toEqual(["two"]);

      await a.page.goto("/household");
      await summary(a.page, h.remove).click();
      await button(a.page, h.removeConfirm).click();
      await expect(status(a.page)).toHaveText(h.done.removed);
      await summary(a.page, h.leave).click();
      await expect(main(a.page)).toContainText(h.leaveLastQuestion);
      await join(b, household);
      await leaveInDatabase(b);
      await button(a.page, h.leaveConfirm).click();
      await expect(status(a.page)).toHaveText(h.done.left);
      await a.page.getByLabel(h.nameLabel).fill("Again");
      await button(a.page, h.create).click();
      await expect(status(a.page)).toHaveText(h.done.created);
      await close();
    });
  });
}

test("an open list follows the others without disturbing what is typed or asked", async ({ browser, baseURL }) => {
  const { a, b, list, path, close } = await setup(browser, baseURL!);
  await addRow(list, "edited");
  const bought = await addRow(list, "seen bought", "bought");
  await addRow(list, "later bought");
  await b.page.goto(path);
  await loaded(b.page);
  await summary(b.page, t.clear).click();
  await b.page.locator("#add-name").fill("half typed");
  await b.page.locator("#add-name").focus();

  await a.page.goto(path);
  await loaded(a.page);
  await a.page.locator("#add-name").fill("from the owner");
  await button(a.page, en.lists.add).click();
  await tick(a.page, "later bought").click();

  await expect(row(b.page, "from the owner")).toHaveCount(1, SOON);
  await expect(tick(b.page, "later bought")).toHaveAttribute("aria-pressed", "true", SOON);
  await expect(b.page.locator("#add-name")).toHaveValue("half typed");
  await expect(b.page.locator("#add-name")).toBeFocused();
  // Still asking about the one item that was bought when it was opened.
  await expect(button(b.page, t.clearConfirm)).toBeVisible();
  await button(b.page, t.clearConfirm).click();
  await expect(row(b.page, "seen bought")).toHaveCount(0);
  expect(await itemNames(list)).toEqual(["edited", "later bought", "from the owner"]);
  expect((await query('SELECT 1 FROM "ListItem" WHERE id = $1', [bought])).length).toBe(0);
  await close();
});

test("changes by others leave an open item sheet and rename sheet alone", async ({ browser, baseURL }) => {
  const { a, b, list, path, close } = await setup(browser, baseURL!);
  await addRow(list, "edited");
  await b.page.goto(path);
  await loaded(b.page);
  await options(b.page, "edited").click();
  const name = field(b.page, en.lists.itemName);
  await name.fill("my change");
  await field(b.page, en.lists.note).fill("my note");
  await name.focus();

  await a.page.goto(path);
  await loaded(a.page);
  // The same item, another one, and the list's name.
  await editItem(a.page, "en", options(a.page, "edited"), { name: "their change", note: "their note" });
  await a.page.locator("#add-name").fill("from the owner");
  await button(a.page, en.lists.add).click();
  await renameList(a.page, "en", "Their name");

  await expect(main(b.page).locator("h1")).toHaveText("Their name", SOON);
  await expect(row(b.page, "from the owner")).toHaveCount(1, SOON);
  await expect(sheet(b.page)).toBeVisible();
  await expect(name).toHaveValue("my change");
  await expect(name).toBeFocused();
  await expect(field(b.page, en.lists.note)).toHaveValue("my note");
  await expect(alert(b.page)).toHaveCount(0);
  await b.page.keyboard.press("Escape");
  await expect(sheet(b.page)).toHaveCount(0);
  await expect(options(b.page, "their change")).toBeFocused();

  await openListOptions(b.page, "en");
  await button(sheet(b.page), en.lists.rename).click();
  const renameField = field(b.page, en.lists.renameLabel);
  await expect(renameField).toHaveValue("Their name");
  await renameField.fill("My name");
  await renameList(a.page, "en", "Again theirs");
  await expect(main(b.page).locator("h1")).toHaveText("Again theirs", SOON);
  await expect(renameField).toHaveValue("My name");
  await expect(renameField).toBeFocused();
  await button(sheet(b.page), en.lists.save).click();
  await expect(sheet(b.page)).toHaveCount(0);
  await expect(main(b.page).locator("h1")).toHaveText("My name");
  await close();
});

test("editing an item that someone removed says so and keeps what was typed", async ({ browser, baseURL }) => {
  const { b, list, path, close } = await setup(browser, baseURL!);
  const id = await addRow(list, "doomed");
  await b.page.goto(path);
  await loaded(b.page);
  await options(b.page, "doomed").click();
  const edit = field(b.page, en.lists.itemName);
  await edit.fill("my change");
  await query('DELETE FROM "ListItem" WHERE id = $1', [id]);
  await expect(alert(b.page).filter({ hasText: en.lists.errors.itemGone })).toBeVisible(SOON);
  await expect(sheet(b.page)).toBeVisible();
  await expect(edit).toHaveValue("my change");
  // Nothing left to remove.
  await expect(button(sheet(b.page), en.lists.removeItem)).toHaveCount(0);
  await button(sheet(b.page), en.lists.save).click();
  await expect(alert(b.page).filter({ hasText: en.lists.errors.itemGone })).toBeVisible();
  await expect(edit).toHaveValue("my change");
  expect(await itemNames(list)).toEqual([]);
  await b.page.keyboard.press("Escape");
  await expect(sheet(b.page)).toHaveCount(0);
  await expect(main(b.page).locator("h1")).toBeFocused();
  await close();
});

for (const locale of ["en", "ar"] as const) {
  const d = data[locale];
  const l = d.m.lists;

  test(`each item's three dots open its sheet, and the list's hold Send, in ${locale}`, async ({ browser, baseURL }) => {
    const { a, list, path, close } = await setup(browser, baseURL!, locale);
    await a.page.goto(path);
    await loaded(a.page);
    // Nothing to send yet.
    await openListOptions(a.page, locale);
    await expect(sheet(a.page).getByRole("link", { name: l.send, exact: true })).toHaveCount(0);
    await a.page.keyboard.press("Escape");

    const one = locale === "ar" ? "بيض" : "one";
    for (const name of [d.item, one]) await addRow(list, name);
    await a.page.reload();
    await loaded(a.page);
    await expect(main(a.page).getByRole("link", { name: l.send, exact: true })).toHaveCount(0);
    await expect(a.page.getByRole("navigation")).toBeHidden();
    await expectLayout(a.page, locale);
    for (const name of [d.item, one]) await expect(options(a.page, name, locale)).toHaveAttribute("aria-haspopup", "dialog");

    await options(a.page, d.item, locale).click();
    await expect(a.page.getByRole("dialog", { name: l.editItem, exact: true })).toBeVisible();
    await expect(field(a.page, l.itemName)).toHaveValue(d.item);
    await expectLayout(a.page, locale);
    await a.page.keyboard.press("Escape");
    await expect(options(a.page, d.item, locale)).toBeFocused();

    await removeItem(a.page, locale, options(a.page, d.item, locale));
    await expect(row(a.page, d.item)).toHaveCount(0);
    await expect(status(a.page).filter({ hasText: l.done.removed })).toBeVisible();
    await expect(options(a.page, one, locale)).toBeFocused();

    await openListOptions(a.page, locale);
    await expect(a.page.getByRole("dialog", { name: d.list, exact: true })).toBeVisible();
    await expectLayout(a.page, locale);
    await button(sheet(a.page), l.delete).click();
    await expect(sheet(a.page)).toContainText(d.m.household.deleteListText);
    await expectLayout(a.page, locale);
    await button(sheet(a.page), l.no).click();
    await openListOptions(a.page, locale);
    await sheet(a.page).getByRole("link", { name: l.send, exact: true }).click();
    await expect(a.page).toHaveURL(`${baseURL}/lists/${list}/send`);
    await expect(main(a.page).getByRole("link", { name: d.m.back, exact: true })).toHaveAttribute("href", path);
    await close();
  });

  test(`edit, remove, rename, send and delete work without JavaScript, in ${locale}`, async ({ browser, baseURL }) => {
    const { a, b, list, path, close } = await setup(browser, baseURL!, locale, false);
    for (const name of ["one", "two"]) await addRow(list, name);
    await a.page.goto(path);
    await options(a.page, "one", locale).click();
    await field(a.page, l.itemName).fill("first");
    await tapScrolled(button(sheet(a.page), l.save));
    await expect(row(a.page, "first")).toHaveCount(1);
    await expect(sheet(a.page)).toHaveCount(0);
    await options(a.page, "two", locale).click();
    await tapScrolled(button(sheet(a.page), l.removeItem));
    await expect(row(a.page, "two")).toHaveCount(0);
    expect(await itemNames(list)).toEqual(["first"]);

    await button(main(a.page), l.listOptions).click();
    await tapScrolled(button(sheet(a.page), l.rename));
    await field(a.page, l.renameLabel).fill(d.list.slice(1));
    await tapScrolled(button(sheet(a.page), l.save));
    await expect(main(a.page).locator("h1")).toHaveText(d.list.slice(1));

    await button(main(a.page), l.listOptions).click();
    await tapScrolled(sheet(a.page).getByRole("link", { name: l.send, exact: true }));
    // The only contact is ticked.
    await main(a.page).locator('[data-bottom-bar] button[type="submit"]').click();
    await expect(a.page).toHaveURL(`${baseURL}/sent/done?to=${b.userId}`);

    await a.page.goto(path);
    await button(main(a.page), l.listOptions).click();
    await tapScrolled(button(sheet(a.page), l.delete));
    await tapScrolled(button(sheet(a.page), l.deleteConfirm));
    await expect(a.page).toHaveURL(`${baseURL}/`);
    expect(await query('SELECT 1 FROM "GroceryList" WHERE id = $1', [list])).toEqual([]);
    await close();
  });
}

test("a forged ?sheet= on another household's list shows nothing of it", async ({ browser, baseURL }) => {
  const mine = await setup(browser, baseURL!);
  const theirs = await setup(browser, baseURL!);
  await addRow(mine.list, "Own item");
  const other = await addRow(theirs.list, "Their secret");
  for (const asked of [other, theirs.list, "nonsense", ""]) {
    await mine.a.page.goto(`${mine.path}?sheet=${asked}`);
    await expect(main(mine.a.page).locator("h1")).toBeVisible();
    await expect(sheet(mine.a.page), asked).toHaveCount(0);
    expect(await mine.a.page.content(), asked).not.toContain("Their secret");
    for (const target of [theirs.path, `/lists/${theirs.list}`]) {
      const html = await (await mine.a.context.request.get(`${target}?sheet=${asked === "" ? "menu" : asked}`)).text();
      expect(html, `${target} ${asked}`).not.toContain("Their secret");
    }
  }
  await mine.close();
  await theirs.close();
});

test("a removed member loses an open list at once, and a later add or mark is not saved", async ({ browser, baseURL }) => {
  const { b, list, path, close } = await setup(browser, baseURL!);
  await addRow(list, "secret one");
  await b.page.goto(path);
  await loaded(b.page);
  await leaveInDatabase(b);
  await b.page.locator("#add-name").fill("too late");
  await button(b.page, en.lists.add).click();
  await expect(b.page.getByText(en.lists.errors.listGone).first()).toBeVisible();
  await expect(b.page.getByText("too late")).toBeVisible();
  await expect(main(b.page)).not.toContainText("secret one", SOON);
  expect(await itemNames(list)).toEqual(["secret one"]);
  await b.page.reload();
  await expect(main(b.page)).toContainText(en.notFound.title);
  await close();
});

test("a mark made offline by a member who is then removed is reported as not saved", async ({ browser, baseURL }) => {
  const { b, list, path, close } = await setup(browser, baseURL!);
  await addRow(list, "offline mark");
  await b.page.goto(path);
  await loaded(b.page);
  await b.context.setOffline(true);
  await tick(b.page, "offline mark").click();
  await expect(main(b.page)).toContainText(en.shopping.failed);
  await leaveInDatabase(b);
  await b.context.setOffline(false);
  await expect(alert(b.page).filter({ hasText: en.lists.errors.listGone })).toBeVisible(SOON);
  // Still said, on the page where the list was.
  await expect(b.page.getByText(new RegExp(`${en.shopping.listNotSaved}|${en.shopping.notSaved}`)).first()).toBeVisible();
  await close();
});

test("a lost connection keeps the mark and the added item, to be tried again", async ({ browser, baseURL }) => {
  const { b, list, path, close } = await setup(browser, baseURL!);
  await addRow(list, "first");
  await b.page.goto(path);
  await loaded(b.page);
  await b.context.setOffline(true);
  await tick(b.page, "first").click();
  await expect(main(b.page)).toContainText(en.shopping.failed);
  await b.page.locator("#add-name").fill("second");
  await button(b.page, en.lists.add).click();
  await expect(alert(b.page).filter({ hasText: en.lists.errors.unavailable }).first()).toBeVisible();
  await expect(b.page.locator("#add-name")).toHaveValue("second");
  await b.context.setOffline(false);
  await button(b.page, en.lists.add).click();
  await button(row(b.page, "first"), `${en.lists.retry}: first`).click();
  await expect(row(b.page, "second")).toHaveCount(1);
  await expect.poll(() => itemNames(list)).toEqual(["first", "second"]);
  await expect.poll(async () => (await query<{ mark: string }>('SELECT mark FROM "ListItem" WHERE "listId" = $1 AND name = $2', [list, "first"]))[0].mark).toBe("bought");
  await close();
});

test("a double tap creates one household, one invitation and one list", async ({ browser, baseURL }) => {
  const a = await openUser(browser, baseURL!, "en", "Sara");
  const b = await openUser(browser, baseURL!, "en", "Omar");
  await befriend(a, b);
  const name = `Twice ${randomUUID()}`;
  await a.page.goto("/household");
  await loaded(a.page);
  await a.page.getByLabel(t.nameLabel).fill(name);
  await button(a.page, t.create).dblclick();
  await expect(status(a.page)).toHaveText(t.done.created);
  await button(a.page, t.inviteButton).dblclick();
  await expect(button(a.page, t.cancelInvite)).toHaveCount(1);
  await a.page.goto("/lists/new");
  await loaded(a.page);
  await a.page.getByLabel(en.lists.newName, { exact: true }).fill("Once");
  await a.page.getByRole("radio", { name: en.lists.forHousehold }).check();
  await button(a.page, en.lists.create).dblclick();
  await expect(a.page).toHaveURL(/\/household\/lists\//);
  const households = await query<{ id: string }>('SELECT id FROM "Household" WHERE name = $1', [name]);
  expect(households).toHaveLength(1);
  expect(await query('SELECT 1 FROM "GroceryList" WHERE "householdId" = $1', [households[0].id])).toHaveLength(1);
  expect(await query('SELECT 1 FROM "HouseholdInviteLog" WHERE "senderId" = $1', [a.userId])).toHaveLength(1);
  // Someone already in a household is told to leave it first, with no way to accept.
  await b.page.goto("/household");
  await b.page.getByLabel(t.nameLabel).fill("Omar's");
  await button(b.page, t.create).click();
  await expect(status(b.page)).toHaveText(t.done.created);
  await expect(main(b.page)).toContainText(t.leaveFirst);
  await expect(button(b.page, t.accept)).toHaveCount(0);
  await expect(button(b.page, t.decline)).toBeVisible();
  await Promise.all([a.context.close(), b.context.close()]);
});

test("the household page follows others without closing a question or losing typed text", async ({ browser, baseURL }) => {
  const { b, household, close } = await setup(browser, baseURL!);
  await b.page.goto("/household");
  await loaded(b.page);
  await summary(b.page, t.leave).click();
  await query('UPDATE "Household" SET name = $2 WHERE id = $1', [household, "Renamed home"]);
  await expect(main(b.page)).toContainText("Renamed home", SOON);
  await expect(button(b.page, t.leaveConfirm)).toBeVisible();
  await close();
});

// A member has nothing to type on the household page; someone without one has.
test("the household page brings an invitation without losing typed text", async ({ browser, baseURL }) => {
  const a = await openUser(browser, baseURL!, "en", "Sara");
  const b = await openUser(browser, baseURL!, "en", "Omar");
  await befriend(a, b);
  const household = randomUUID();
  await query('INSERT INTO "Household" (id, name) VALUES ($1, $2)', [household, "Sara home"]);
  await join(a, household);
  await b.page.goto("/household");
  await loaded(b.page);
  const name = b.page.getByLabel(t.nameLabel);
  await name.fill("half typed");
  await query('INSERT INTO "HouseholdInvite" (id, "householdId", "senderId", "recipientId") VALUES ($1, $2, $3, $4)',
    [randomUUID(), household, a.userId, b.userId]);
  await expect(main(b.page)).toContainText("Sara home", SOON);
  await expect(name).toHaveValue("half typed");
  await expect(name).toBeFocused();
  await Promise.all([a.context.close(), b.context.close()]);
});

test("the leave question names the next owner, and the last member is warned again", async ({ browser, baseURL }) => {
  const { a, b, household, list, close, d } = await setup(browser, baseURL!);
  await a.page.goto("/household");
  await loaded(a.page);
  await summary(a.page, t.leave).click();
  await expect(main(a.page)).toContainText(`${t.leaveOwnerQuestion} ${d.b}`);
  // The other one goes while the question is open.
  await leaveInDatabase(b);
  await expect(main(a.page).getByRole("listitem").filter({ hasText: d.b }).filter({ hasText: t.remove })).toHaveCount(0, SOON);
  await button(a.page, t.leaveConfirm).click();
  await expect(alert(a.page)).toHaveText(t.errors.lastMember);
  expect(await memberCount(household)).toBe(1);
  await summary(a.page, t.leave).click();
  await expect(main(a.page)).toContainText(t.leaveLastQuestion);
  await button(a.page, t.leaveConfirm).click();
  await expect(status(a.page)).toHaveText(t.done.left);
  expect(await query('SELECT 1 FROM "Household" WHERE id = $1', [household])).toHaveLength(0);
  expect(await query('SELECT 1 FROM "GroceryList" WHERE id = $1', [list])).toHaveLength(0);
  await close();
});

/** Marks do not reach the server; asking for changes still does. */
const breakMarks = (page: Page) =>
  page.route("**/api/household", (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));

/** Where every item's row is, to see that a failed mark moves nothing. */
const places = (page: Page) =>
  main(page).getByRole("listitem").evaluateAll((rows) =>
    rows.map((row) => {
      const { x, y, width, height } = row.getBoundingClientRect();
      return [x, y + window.scrollY, width, height].map(Math.round);
    }),
  );

test("the create form says one is already in a household when the page changes to it", async ({ browser, baseURL }) => {
  const a = await openUser(browser, baseURL!, "en", "Sara");
  // Without asking for changes, the page still shows the form when it is sent.
  await a.page.route((url) => url.pathname === "/api/household", (route) => route.abort());
  await a.page.goto("/household");
  await loaded(a.page);
  await a.page.getByLabel(t.nameLabel).fill("Second");
  const household = randomUUID();
  await query('INSERT INTO "Household" (id, name) VALUES ($1, $2)', [household, "First"]);
  await join(a, household);
  await button(a.page, t.create).click();
  await expect(alert(a.page)).toHaveText(t.errors.inHousehold);
  await expect(alert(a.page)).toBeFocused();
  await expect(main(a.page).getByRole("heading", { name: "First" })).toBeVisible();
  await expect(a.page.getByLabel(t.nameLabel)).toHaveCount(0);
  await a.context.close();
});

test("an error of the create form is gone once the page shows a household", async ({ browser, baseURL }) => {
  const a = await openUser(browser, baseURL!, "en", "Sara");
  const changes = (url: URL) => url.pathname === "/api/household";
  await a.page.route(changes, (route) => route.abort());
  await a.page.goto("/household");
  await loaded(a.page);
  // Passes the browser's `required`, and not the server.
  await a.page.getByLabel(t.nameLabel).fill("   ");
  await button(a.page, t.create).click();
  await expect(alert(a.page)).toHaveText(t.errors.nameRequired);
  const household = randomUUID();
  await query('INSERT INTO "Household" (id, name) VALUES ($1, $2)', [household, "First"]);
  await join(a, household);
  await a.page.unroute(changes);
  await expect(main(a.page).getByRole("heading", { name: "First" })).toBeVisible(SOON);
  await expect(main(a.page).getByText(t.errors.nameRequired)).toHaveCount(0);
  await expect(alert(a.page)).toHaveCount(0);
  await a.context.close();
});

for (const locale of ["en", "ar"] as const) {
  const d = data[locale];
  const m = d.m;

  test(`the Unavailable button is beside the name, or below it with large text, and failing moves no row, in ${locale}`, async ({ browser, baseURL }) => {
    const { b, list, path, close } = await setup(browser, baseURL!, locale);
    const names = [d.item, "one"];
    for (const name of names) await addRow(list, name);
    await b.page.goto(path);
    await loaded(b.page);
    await breakMarks(b.page);
    const side = (name: string) => row(b.page, name).getByRole("button", { name: new RegExp(`^(${m.shopping.unavailable}|${m.lists.retry}):`) });
    const boxes = async (name: string) => ({ main: (await tick(b.page, name).boundingBox())!, side: (await side(name).boundingBox())! });

    for (const name of names) {
      const box = await boxes(name);
      expect(box.side.y, name).toBeLessThan(box.main.y + box.main.height / 2);
      expect(locale === "ar" ? box.side.x < box.main.x : box.side.x > box.main.x, name).toBe(true);
      expect(box.side.height, name).toBeGreaterThanOrEqual(44);
    }
    let before = await places(b.page);
    await side(names[0]).click();
    await expect(row(b.page, names[0])).toContainText(m.shopping.notSaved);
    expect(await places(b.page)).toEqual(before);

    await b.page.evaluate(() => void (document.documentElement.style.fontSize = "150%"));
    for (const name of names) {
      const box = await boxes(name);
      expect(box.side.y, name).toBeGreaterThanOrEqual(box.main.y + box.main.height - 1);
      expect(box.side.height, name).toBeGreaterThanOrEqual(44);
    }
    before = await places(b.page);
    await side(names[1]).click();
    await expect(row(b.page, names[1])).toContainText(m.shopping.notSaved);
    expect(await places(b.page)).toEqual(before);
    expect((await boxes(names[1])).side.height).toBeGreaterThanOrEqual(44);
    await close();
  });

  test(`a list deleted while open with failed marks gives one notice of them, in ${locale}`, async ({ browser, baseURL }) => {
    const { b, list, path, close } = await setup(browser, baseURL!, locale);
    for (const name of ["one", "two"]) await addRow(list, name);
    await b.page.goto(path);
    await loaded(b.page);
    await breakMarks(b.page);
    for (const name of ["one", "two"]) {
      await tick(b.page, name).click();
      await expect(row(b.page, name)).toContainText(m.shopping.notSaved);
    }
    const notice = b.page.getByRole("region", { name: m.shopping.listNotSaved });
    await expect(notice).toHaveCount(0);
    await query('DELETE FROM "GroceryList" WHERE id = $1', [list]);
    await expect(b.page.getByText(m.lists.errors.listGone)).toBeVisible(SOON);
    await expect(notice.getByRole("listitem")).toHaveCount(1);
    await expect(notice.getByRole("link", { name: d.list })).toBeVisible();
    await expect(b.page.getByText(m.shopping.listNotSaved)).toHaveCount(1);
    await expect(b.page.getByText(m.lists.errors.listGone)).toHaveCount(1);
    await expect(b.page.getByText(m.shopping.failed)).toHaveCount(0);
    // The list's page and the notice; Next's own announcer is empty.
    await expect(b.page.getByRole("alert").filter({ hasText: /\S/ })).toHaveCount(2);
    await close();
  });
}
