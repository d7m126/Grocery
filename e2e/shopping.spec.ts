import { expect, test, type Browser, type Page, type Route } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";

import { ar } from "../src/i18n/messages/ar";
import { en } from "../src/i18n/messages/en";
import { formatCount, formatNumber } from "../src/lists/format";
import { lowContrastTexts, openFromProfile, query, setLocale, signIn, signInOnPage, switchLanguage, tokenHash, type Locale } from "./helpers";

// Long names without spaces are the worst case for a narrow screen.
const data = {
  en: {
    m: en, foreign: /\p{Script=Arabic}/u, other: "العربية", a: "Sara", b: "Omar", list: "Weekly",
    items: ["Milk", "B".repeat(80), "Bread"], note: "C".repeat(120),
  },
  ar: {
    m: ar, foreign: /\p{Script=Latin}/u, other: "English", a: "سارة", b: "عمر", list: "الأسبوع",
    items: ["حليب", "ح".repeat(80), "خبز"], note: "ن".repeat(120),
  },
};

async function openUser(browser: Browser, baseURL: string, locale: Locale, name: string, js = true) {
  const context = await browser.newContext({ baseURL, javaScriptEnabled: js });
  await setLocale(context, baseURL, locale);
  const user = await signIn(context, baseURL, name);
  const page = await context.newPage();
  await page.setViewportSize({ width: 320, height: 640 });
  return { ...user, context, page };
}
type User = Awaited<ReturnType<typeof openUser>>;

/** A list from `a` that `b` has in their inbox, written straight to the database. */
async function makeSent(a: User, b: User, name: string, items: string[], status = "accepted", note: string | null = null) {
  const id = randomUUID();
  await query(`INSERT INTO "SentList" (id, "senderId", "recipientId", name, status) VALUES ($1, $2, $3, $4, $5)`,
    [id, a.userId, b.userId, name, status]);
  const itemIds: string[] = [];
  for (const [position, item] of items.entries()) {
    itemIds.push(randomUUID());
    await query(
      `INSERT INTO "SentItem" (id, "sentListId", position, name, quantity, unit, note) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [itemIds[position], id, position, item, position ? null : "1.5", position ? null : "litre", position === 1 ? note : null],
    );
  }
  return { id, itemIds };
}

/** A sender and a recipient with one accepted list, both in the same language. */
async function setup(browser: Browser, baseURL: string, locale: Locale = "en", js = true) {
  const d = data[locale];
  const a = await openUser(browser, baseURL, locale, d.a, js);
  const b = await openUser(browser, baseURL, locale, d.b, js);
  const list = await makeSent(a, b, d.list, d.items, "accepted", d.note);
  const close = () => Promise.all([a.context.close(), b.context.close()]);
  return { a, b, ...list, inbox: `/inbox/list/${list.id}`, sent: `/sent/${list.id}`, close };
}

/** A change made by someone else, seen by open pages through the version. */
async function elsewhere(listId: string, itemId: string, mark: string | null) {
  await query('UPDATE "SentItem" SET mark = $2 WHERE id = $1', [itemId, mark]);
  await query('UPDATE "SentList" SET version = version + 1 WHERE id = $1', [listId]);
}

const saved = async (listId: string) =>
  (await query<{ mark: string | null }>('SELECT mark FROM "SentItem" WHERE "sentListId" = $1 ORDER BY position', [listId]))
    .map((row) => row.mark);
const isFinished = async (listId: string) =>
  (await query<{ finishedAt: Date | null }>('SELECT "finishedAt" FROM "SentList" WHERE id = $1', [listId]))[0].finishedAt !== null;

const main = (page: Page) => page.getByRole("main");
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const summary = (page: Page, name: string) => page.locator("summary").getByText(name, { exact: true });
const row = (page: Page, item: string) => main(page).getByRole("listitem").filter({ hasText: item });
/** The big button of an item, which marks it bought. */
const tick = (page: Page, item: string) => row(page, item).getByRole("button").first();
/** The second button: unavailable, or retry after a failure. */
const second = (page: Page, item: string) => row(page, item).getByRole("button").nth(1);
const failedNotice = (page: Page) => page.getByRole("region", { name: en.shopping.listNotSaved });
const warnsOnLeave = (page: Page) =>
  page.evaluate(() => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
/** To Lists by its tab, or to History through Profile. */
const navigate = (page: Page, name: string) =>
  name === en.inbox.title || name === ar.inbox.title
    ? openFromProfile(page, "/inbox")
    : page.getByRole("navigation").getByRole("link", { name }).click();
const loaded = (page: Page) => page.waitForLoadState("networkidle");
/** Within a few polls. */
const soon = { timeout: 12_000 };

async function expectLayout(page: Page, locale: Locale) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  expect(await lowContrastTexts(page)).toEqual([]);
  await expect(page.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
  const visible = await page.locator("body").innerText();
  expect(visible.replace(data[locale].other, "")).not.toMatch(data[locale].foreign);
  for (const control of await page.locator("main :is(button, summary, a)").all()) {
    if (!(await control.isVisible())) continue;
    const box = (await control.boundingBox())!;
    const what = await control.innerText();
    expect(box.height, what).toBeGreaterThanOrEqual(44);
    expect(box.width, what).toBeGreaterThanOrEqual(44);
  }
}

/** Where every row is, to see that taps move nothing. */
const places = (page: Page) =>
  main(page).getByRole("listitem").evaluateAll((rows) =>
    rows.map((row) => {
      const { x, y, width, height } = row.getBoundingClientRect();
      return [x, y + window.scrollY, width, height].map(Math.round);
    }),
  );

const progress = (locale: Locale, done: number, unavailable = 0) => {
  const text = data[locale].m.shopping.progress.replace("#", formatNumber(locale, done)).replace("%", formatNumber(locale, 3));
  return unavailable ? `${text} · ${formatCount(locale, unavailable, data[locale].m.shopping.unavailableCount)}` : text;
};

for (const locale of ["en", "ar"] as const) {
  const d = data[locale];
  const t = d.m.shopping;
  const [milk, long, bread] = d.items;

  test.describe(`shopping in ${locale}`, () => {
    test("mark, finish and reopen, while the sender follows", async ({ browser, baseURL }) => {
      const { a, b, id, inbox, sent, close } = await setup(browser, baseURL!, locale);
      await a.page.goto(sent);
      await b.page.goto(inbox);
      await loaded(b.page);
      await expect(tick(b.page, milk)).toHaveAttribute("aria-pressed", "false");
      await expect(tick(b.page, milk)).toHaveAccessibleDescription(t.notMarked);
      await expectLayout(b.page, locale);
      const before = await places(b.page);

      await tick(b.page, milk).click();
      await expect(tick(b.page, milk)).toHaveAttribute("aria-pressed", "true");
      await expect(tick(b.page, milk)).toHaveAccessibleDescription(t.bought);
      await second(b.page, long).click();
      await expect(second(b.page, long)).toHaveAttribute("aria-pressed", "true");
      await expect(second(b.page, long)).toHaveAccessibleName(`${t.unavailable}: ${long}`);
      await expect(tick(b.page, long)).toHaveAccessibleDescription(t.unavailable);
      await expect(main(b.page)).toContainText(progress(locale, 2, 1));
      await expect.poll(() => saved(id)).toEqual(["bought", "unavailable", null]);
      expect(await places(b.page)).toEqual(before);
      await expectLayout(b.page, locale);

      // A second tap takes the mark away; bought replaces unavailable.
      await tick(b.page, milk).click();
      await expect.poll(() => saved(id)).toEqual([null, "unavailable", null]);
      await tick(b.page, long).click();
      await expect.poll(() => saved(id)).toEqual([null, "bought", null]);
      await second(b.page, long).click();
      await tick(b.page, milk).click();
      await expect.poll(() => saved(id)).toEqual(["bought", "unavailable", null]);
      expect(await places(b.page)).toEqual(before);

      // The sender sees it without reloading, and cannot change it.
      await expect(main(a.page)).toContainText(progress(locale, 2, 1), soon);
      await expect(row(a.page, milk)).toContainText(t.bought);
      await expect(row(a.page, long)).toContainText(t.unavailable);
      await expect(row(a.page, bread)).toContainText(t.notMarked);
      await expect(main(a.page).getByRole("listitem").getByRole("button")).toHaveCount(0);
      await expect(button(a.page, t.finishConfirm)).toHaveCount(0);
      await expectLayout(a.page, locale);

      await summary(b.page, t.finish).click();
      await expect(main(b.page).getByText(formatCount(locale, 1, t.finishQuestion))).toBeVisible();
      await expectLayout(b.page, locale);
      await button(b.page, t.finishConfirm).click();
      await expect(main(b.page).getByRole("status")).toHaveText(t.done.finished);
      await expect(main(b.page).getByRole("status")).toBeFocused();
      await expect(main(b.page).getByRole("listitem").getByRole("button")).toHaveCount(0);
      await expect(row(b.page, milk)).toContainText(t.bought);
      expect(await isFinished(id)).toBe(true);
      await expectLayout(b.page, locale);

      await expect(main(a.page).getByText(t.finished)).toBeVisible(soon);
      // History says that it is finished; its page says how much was done.
      const history = await a.context.newPage();
      await history.goto("/sent");
      await expect(main(history)).toContainText(t.finished);
      await expectLayout(history, locale);
      await main(history).locator(`a[href="/sent/${id}"]`).click();
      await expect(main(history)).toContainText(progress(locale, 2, 1));
      await history.close();

      await button(b.page, t.reopen).click();
      await expect(main(b.page).getByRole("status")).toHaveText(t.done.reopened);
      await expect(main(b.page).getByRole("status")).toBeFocused();
      await expect(tick(b.page, bread)).toBeVisible();
      expect(await isFinished(id)).toBe(false);
      // The open sent view follows too.
      await expect(main(a.page)).not.toContainText(t.finished, soon);

      // With everything marked, finishing asks nothing.
      await tick(b.page, bread).click();
      await expect(button(b.page, t.finish)).toBeEnabled();
      await button(b.page, t.finish).click();
      await expect(main(b.page).getByRole("status")).toHaveText(t.done.finished);
      await close();
    });

    test("works without JavaScript", async ({ browser, baseURL }) => {
      const { a, b, id, inbox, sent, close } = await setup(browser, baseURL!, locale, false);
      await b.page.goto(inbox);
      await tick(b.page, milk).click();
      await expect(tick(b.page, milk)).toHaveAttribute("aria-pressed", "true");
      await second(b.page, long).click();
      await expect(second(b.page, long)).toHaveAttribute("aria-pressed", "true");
      await tick(b.page, milk).click();
      await expect(tick(b.page, milk)).toHaveAttribute("aria-pressed", "false");
      expect(await saved(id)).toEqual([null, "unavailable", null]);
      await summary(b.page, t.finish).click();
      await button(b.page, t.finishConfirm).click();
      await expect(main(b.page).getByRole("status")).toHaveText(t.done.finished);
      await a.page.goto(sent);
      await expect(main(a.page)).toContainText(t.finished);
      await button(b.page, t.reopen).click();
      await expect(main(b.page).getByRole("status")).toHaveText(t.done.reopened);
      expect(await isFinished(id)).toBe(false);
      await close();
    });
  });
}

const [milk, long, bread] = data.en.items;

/** Holds back every mark until the test lets it go. */
async function holdMarks(page: Page) {
  const held: Route[] = [];
  await page.route("**/api/shopping", (route) => void held.push(route));
  return held;
}
/** Makes marks fail while `failing` is true. */
async function breakMarks(page: Page) {
  const state = { failing: true };
  await page.route("**/api/shopping", (route) => (state.failing ? route.abort("connectionreset") : route.fallback()));
  return state;
}

test("quick taps show at once and the last one wins, whatever order they arrive in", async ({ browser, baseURL }) => {
  const { b, id, inbox, close } = await setup(browser, baseURL!);
  await b.page.goto(inbox);
  await loaded(b.page);
  const held = await holdMarks(b.page);
  const before = await places(b.page);

  await tick(b.page, milk).click();
  await second(b.page, milk).click();
  await tick(b.page, bread).click();
  await tick(b.page, bread).click();
  await second(b.page, long).click();
  await expect.poll(() => held.length).toBe(5);
  // Nothing has reached the server, and everything shows.
  await expect(second(b.page, milk)).toHaveAttribute("aria-pressed", "true");
  await expect(tick(b.page, bread)).toHaveAttribute("aria-pressed", "false");
  await expect(second(b.page, long)).toHaveAttribute("aria-pressed", "true");
  await expect(main(b.page)).toContainText(progress("en", 2, 2));
  await expect(main(b.page).getByText(en.shopping.saving)).toBeVisible();
  expect(await places(b.page)).toEqual(before);
  await summary(b.page, en.shopping.finish).click();
  await expect(button(b.page, en.shopping.finishConfirm)).toBeDisabled();
  expect(await warnsOnLeave(b.page)).toBe(true);

  // The newest reaches the server first.
  for (const route of [...held].reverse()) await route.fulfill({ response: await route.fetch() });
  await expect(main(b.page).getByText(en.shopping.saving)).toHaveCount(0);
  expect(await saved(id)).toEqual(["unavailable", "unavailable", null]);
  await expect(second(b.page, milk)).toHaveAttribute("aria-pressed", "true");
  await expect(tick(b.page, bread)).toHaveAttribute("aria-pressed", "false");
  await expect(button(b.page, en.shopping.finishConfirm)).toBeEnabled();
  expect(await warnsOnLeave(b.page)).toBe(false);

  // In order to the server, the answers back to front.
  held.length = 0;
  await tick(b.page, bread).click();
  await second(b.page, bread).click();
  await expect.poll(() => held.length).toBe(2);
  const first = await held[0].fetch();
  const last = await held[1].fetch();
  await held[1].fulfill({ response: last });
  await held[0].fulfill({ response: first });
  await expect(main(b.page).getByText(en.shopping.saving)).toHaveCount(0);
  await expect(second(b.page, bread)).toHaveAttribute("aria-pressed", "true");
  expect((await saved(id))[2]).toBe("unavailable");
  await close();
});

test("a failed mark stays visible everywhere until it is retried or discarded", async ({ browser, baseURL }) => {
  const { a, b, id, inbox, sent, close } = await setup(browser, baseURL!);
  await b.page.goto(inbox);
  await loaded(b.page);
  const network = await breakMarks(b.page);

  await tick(b.page, milk).click();
  await expect(row(b.page, milk)).toContainText(en.shopping.notSaved);
  await expect(second(b.page, milk)).toHaveAccessibleName(`${en.lists.retry}: ${milk}`);
  await expect(tick(b.page, milk)).toHaveAccessibleDescription(en.shopping.notSaved);
  await expect(main(b.page).getByRole("alert")).toHaveText(`${en.shopping.notSaved}: ${milk}`);
  await expect(main(b.page)).toContainText(progress("en", 0)); // Not counted as saved.
  await expect(main(b.page).getByText(en.shopping.failed)).toBeVisible();
  expect(await warnsOnLeave(b.page)).toBe(true);
  await summary(b.page, en.shopping.finish).click();
  await expect(button(b.page, en.shopping.finishConfirm)).toBeDisabled();
  await expectLayout(b.page, "en");
  await a.page.goto(sent);
  await expect(row(a.page, milk)).toContainText(en.shopping.notMarked);

  // Kept while elsewhere in the app, and on coming back.
  await navigate(b.page, en.lists.title);
  await expect(b.page).toHaveURL(`${baseURL}/`);
  await expect(failedNotice(b.page)).toContainText(data.en.list);
  expect(await warnsOnLeave(b.page)).toBe(true);
  await failedNotice(b.page).getByRole("link", { name: data.en.list }).click();
  await expect(b.page).toHaveURL(`${baseURL}${inbox}`);
  await expect(row(b.page, milk)).toContainText(en.shopping.notSaved);
  await expect(failedNotice(b.page)).toHaveCount(0);

  // A retry that fails again, then one from another page that works.
  await second(b.page, milk).click();
  await expect(row(b.page, milk)).toContainText(en.shopping.notSaved);
  await navigate(b.page, en.lists.title);
  network.failing = false;
  await failedNotice(b.page).getByRole("button", { name: en.lists.retry }).click();
  await expect(failedNotice(b.page)).toHaveCount(0);
  await expect.poll(() => saved(id)).toEqual(["bought", null, null]);
  await expect.poll(() => warnsOnLeave(b.page)).toBe(false);

  // Discarding shows what the server has.
  await b.page.goto(inbox);
  await loaded(b.page);
  network.failing = true;
  await tick(b.page, bread).click();
  await second(b.page, long).click();
  await expect(row(b.page, long)).toContainText(en.shopping.notSaved);
  await button(b.page, en.shopping.discard).click();
  await expect(row(b.page, long)).not.toContainText(en.shopping.notSaved);
  await expect(row(b.page, bread)).not.toContainText(en.shopping.notSaved);
  await expect(tick(b.page, bread)).toHaveAttribute("aria-pressed", "false");
  await expect(tick(b.page, milk)).toHaveAttribute("aria-pressed", "true");
  expect(await warnsOnLeave(b.page)).toBe(false);
  expect(await saved(id)).toEqual(["bought", null, null]);
  await close();
});

for (const locale of ["en", "ar"] as const) {
  test(`a mark that fails moves no item at 320px, in ${locale}`, async ({ browser, baseURL }) => {
    const { b, inbox, close } = await setup(browser, baseURL!, locale);
    const [first] = data[locale].items;
    await b.page.goto(inbox);
    await loaded(b.page);
    await breakMarks(b.page);
    const before = await places(b.page);
    await tick(b.page, first).click();
    await expect(row(b.page, first)).toContainText(data[locale].m.shopping.notSaved);
    await expectLayout(b.page, locale);
    expect(await places(b.page)).toEqual(before);
    await close();
  });
}

test("navigation does not wait for marks that are still being sent", async ({ browser, baseURL }) => {
  const { b, id, inbox, close } = await setup(browser, baseURL!);
  await b.page.goto(inbox);
  await loaded(b.page);
  const held = await holdMarks(b.page);
  await tick(b.page, milk).click();
  await tick(b.page, bread).click();
  await navigate(b.page, en.lists.title);
  await expect(b.page).toHaveURL(`${baseURL}/`, { timeout: 3_000 });
  await main(b.page).locator(`a[href="/inbox/list/${id}"]`).click();
  await expect(tick(b.page, milk)).toHaveAttribute("aria-pressed", "true", { timeout: 3_000 });
  for (const route of held) await route.continue();
  await expect.poll(() => saved(id)).toEqual(["bought", null, "bought"]);
  await close();
});

test("failed marks are forgotten on signing out and when someone else is signed in", async ({ browser, baseURL }) => {
  const { a, b, inbox, close } = await setup(browser, baseURL!);
  await b.page.goto(inbox);
  await loaded(b.page);
  await breakMarks(b.page);
  await tick(b.page, milk).click();
  await expect(row(b.page, milk)).toContainText(en.shopping.notSaved);
  await navigate(b.page, en.lists.title);
  await expect(failedNotice(b.page)).toBeVisible();

  // Someone else signs in in this browser; the next fresh layout shows it.
  await b.context.addCookies([{ name: "session", value: a.token, url: baseURL! }]);
  await navigate(b.page, en.profile.title);
  await switchLanguage(b.page, "ar");
  await expect(b.page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(b.page.getByRole("region", { name: ar.shopping.listNotSaved })).toHaveCount(0);
  await expect.poll(() => warnsOnLeave(b.page)).toBe(false);

  // The session runs out while a mark has failed.
  const token = randomBytes(32).toString("base64url");
  await query(`INSERT INTO "Session" ("tokenHash", "userId", "expiresAt") VALUES ($1, $2, now() + interval '1 day')`, [tokenHash(token), b.userId]);
  await b.context.addCookies([{ name: "session", value: token, url: baseURL! }]);
  await setLocale(b.context, baseURL!, "en");
  await b.page.goto(inbox);
  await loaded(b.page);
  await tick(b.page, milk).click();
  await expect(row(b.page, milk)).toContainText(en.shopping.notSaved);
  await query('DELETE FROM "Session" WHERE "userId" = $1', [b.userId]);
  await navigate(b.page, en.lists.title);
  await expect(b.page).toHaveURL(/\/sign-in/);
  // The mark is kept for its owner: not shown to whoever is here, only said.
  await expect(failedNotice(b.page)).toHaveCount(0);
  await expect(b.page.getByRole("status").filter({ hasText: en.signIn.unsaved })).toBeVisible();
  await expect(b.page.locator("body")).not.toContainText(data.en.list);
  await expect.poll(() => warnsOnLeave(b.page)).toBe(true);
  await signInOnPage(b.page, b.phone, en.signIn);
  await expect(b.page).toHaveURL(`${baseURL}/`);
  await expect(failedNotice(b.page)).toContainText(data.en.list);
  await expect.poll(() => warnsOnLeave(b.page)).toBe(true);
  await close();
});

/** As a session running out, and signing in again elsewhere with the same cookie. */
const endSession = (user: User) => query('DELETE FROM "Session" WHERE "userId" = $1', [user.userId]);
const restoreSession = (user: User) =>
  query(`INSERT INTO "Session" ("tokenHash", "userId", "expiresAt") VALUES ($1, $2, now() + interval '1 day')`,
    [tokenHash(user.token), user.userId]);

const visibility = (page: Page, state: "hidden" | "visible") =>
  page.evaluate((state) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);

const isPoll = (url: string) => url.includes("/api/shopping?");

/**
 * Taps, and ends the session before the mark reaches the server. The mark is
 * then unsaved when any request is refused, so the page is never loaded again.
 */
async function tapAsSessionEnds(user: User, control: ReturnType<typeof tick>, meanwhile = async () => {}) {
  const held = await holdMarks(user.page);
  await control.click();
  await expect.poll(() => held.length).toBe(1);
  await meanwhile();
  await endSession(user);
  await held[0].continue();
  await user.page.unroute("**/api/shopping");
}

test("a tap after the session ran out keeps the page and offers to sign in", async ({ browser, baseURL }) => {
  const { b, id, inbox, close } = await setup(browser, baseURL!);
  await b.page.goto(inbox);
  await loaded(b.page);
  const refusedPoll = b.page.waitForResponse((r) => isPoll(r.url()) && r.status() === 401, soon);
  await tapAsSessionEnds(b, tick(b.page, milk));
  await expect(row(b.page, milk)).toContainText(en.shopping.notSaved);
  await expect(main(b.page).getByText(en.shopping.signedOut)).toBeVisible();
  await refusedPoll; // Nor does a refused poll leave the page.
  await loaded(b.page);
  await expect(b.page).toHaveURL(`${baseURL}${inbox}`);
  await expect(row(b.page, milk)).toContainText(en.shopping.notSaved);
  await button(b.page, en.signIn.title).click();
  await expect(b.page).toHaveURL(/\/sign-in/);
  await expect(failedNotice(b.page)).toHaveCount(0);
  expect(await saved(id)).toEqual([null, null, null]);
  await close();
});

for (const locale of ["en", "ar"] as const) {
  test(`the signed-out message goes after a request that works, in ${locale}`, async ({ browser, baseURL }) => {
    const { b, id, inbox, close } = await setup(browser, baseURL!, locale);
    const { m } = data[locale];
    const t = m.shopping;
    const [first, second_, third] = data[locale].items;
    const notice = b.page.getByRole("region", { name: t.listNotSaved });
    await b.page.goto(inbox);
    await loaded(b.page);

    // On the list's own page.
    await tapAsSessionEnds(b, tick(b.page, first));
    await expect(main(b.page).getByText(t.signedOut)).toBeVisible();
    await expect(button(b.page, m.signIn.title)).toBeVisible();
    await expectLayout(b.page, locale);
    await tick(b.page, third).click(); // Refused too, and drops nothing.
    for (const item of [first, third]) await expect(row(b.page, item)).toContainText(t.notSaved);
    await restoreSession(b);
    await tick(b.page, second_).click();
    await expect.poll(() => saved(id)).toEqual([null, "bought", null]);
    await expect(main(b.page).getByText(t.signedOut)).toHaveCount(0);
    await expect(main(b.page).getByText(t.failed)).toBeVisible();
    for (const item of [first, third]) await expect(row(b.page, item)).toContainText(t.notSaved);

    // In the notice on another page.
    await tapAsSessionEnds(b, second(b.page, first), async () => {
      await navigate(b.page, m.lists.title);
      await expect(b.page).toHaveURL(`${baseURL}/`);
    });
    await expect(notice.getByText(t.signedOut)).toBeVisible();
    await expect(notice.getByRole("button", { name: m.signIn.title })).toBeVisible();
    await expectLayout(b.page, locale);
    await restoreSession(b);
    await navigate(b.page, m.inbox.title); // Its page asks for changes.
    await expect(notice.getByText(t.signedOut)).toHaveCount(0);
    await expect(notice.getByRole("button", { name: m.lists.retry })).toBeVisible();
    await notice.getByRole("button", { name: m.lists.retry }).click();
    await expect.poll(() => saved(id)).toEqual(["bought", "bought", "bought"]);
    await close();
  });
}

test("polling starts again once the session is valid and the page is visible", async ({ browser, baseURL }) => {
  const { b, id, itemIds, inbox, close } = await setup(browser, baseURL!);
  await b.page.goto(inbox);
  await loaded(b.page);
  let asked = 0;
  b.page.on("request", (request) => void (isPoll(request.url()) && asked++));
  const refusedPoll = b.page.waitForResponse((r) => isPoll(r.url()) && r.status() === 401, soon);
  await tapAsSessionEnds(b, tick(b.page, milk));
  await refusedPoll;
  await loaded(b.page);
  const before = asked;
  await b.page.waitForTimeout(7_000);
  expect(asked).toBe(before);

  await restoreSession(b);
  await visibility(b.page, "hidden");
  await visibility(b.page, "visible");
  await expect(main(b.page).getByText(en.shopping.signedOut)).toHaveCount(0);
  await elsewhere(id, itemIds[2], "bought");
  // It goes on asking, not only once.
  await expect(tick(b.page, bread)).toHaveAttribute("aria-pressed", "true", soon);
  await expect(row(b.page, milk)).toContainText(en.shopping.notSaved);
  await close();
});

test("finishing is refused when more items are unmarked than were seen", async ({ browser, baseURL }) => {
  const { b, id, itemIds, inbox, close } = await setup(browser, baseURL!);
  for (const item of itemIds) await query(`UPDATE "SentItem" SET mark = 'bought' WHERE id = $1`, [item]);
  await b.page.goto(inbox);
  await loaded(b.page);
  // Without the version, so that the page cannot know before the button is used.
  await query('UPDATE "SentItem" SET mark = NULL WHERE id = $1', [itemIds[2]]);
  await button(b.page, en.shopping.finish).click();
  await expect(main(b.page).getByRole("alert")).toHaveText(en.shopping.errors.unmarked);
  await expect(main(b.page).getByRole("alert")).toBeFocused();
  await expect(tick(b.page, bread)).toHaveAttribute("aria-pressed", "false");
  expect(await isFinished(id)).toBe(false);
  await summary(b.page, en.shopping.finish).click();
  await button(b.page, en.shopping.finishConfirm).click();
  await expect(main(b.page).getByRole("status")).toHaveText(en.shopping.done.finished);
  await close();
});

test("a mark on a list finished elsewhere is refused, and the message goes on reopening", async ({ browser, baseURL }) => {
  const { b, id, inbox, close } = await setup(browser, baseURL!);
  await b.page.goto(inbox);
  await loaded(b.page);
  await query('UPDATE "SentList" SET "finishedAt" = now(), version = version + 1 WHERE id = $1', [id]);
  await tick(b.page, milk).click();
  await expect(main(b.page).getByRole("alert")).toHaveText(en.shopping.errors.refused);
  await expect(button(b.page, en.shopping.reopen)).toBeVisible(soon);
  expect(await saved(id)).toEqual([null, null, null]);

  await button(b.page, en.shopping.reopen).click();
  await expect(main(b.page).getByRole("status")).toHaveText(en.shopping.done.reopened);
  await expect(tick(b.page, milk)).toBeVisible();
  await expect(main(b.page).getByText(en.shopping.errors.refused)).toHaveCount(0);
  await close();
});

test("a refused mark's message goes if the list was reopened before the page saw it finished", async ({ browser, baseURL }) => {
  const { b, id, inbox, close } = await setup(browser, baseURL!);
  await b.page.goto(inbox);
  await loaded(b.page);
  await b.page.route("**/api/shopping?*", (route) => route.abort("connectionreset"));
  await finishElsewhere(id);
  await tick(b.page, milk).click();
  await expect(main(b.page).getByRole("alert")).toHaveText(en.shopping.errors.refused);
  await expect(button(b.page, en.shopping.reopen)).toHaveCount(0);
  await reopenElsewhere(id);
  await b.page.unroute("**/api/shopping?*");
  await expect(main(b.page).getByText(en.shopping.errors.refused)).toHaveCount(0, soon);
  await expect(tick(b.page, milk)).toHaveAttribute("aria-pressed", "false");
  await close();
});

test("failed marks are listed on their list's not-found page", async ({ browser, baseURL }) => {
  const { b, id, inbox, close } = await setup(browser, baseURL!);
  await b.page.goto(inbox);
  await loaded(b.page);
  const network = await breakMarks(b.page);
  await tick(b.page, milk).click();
  await expect(row(b.page, milk)).toContainText(en.shopping.notSaved);
  await navigate(b.page, en.lists.title);
  await expect(b.page).toHaveURL(`${baseURL}/`);
  await removeElsewhere(id);
  await failedNotice(b.page).getByRole("link", { name: data.en.list }).click();
  await expect(b.page).toHaveURL(`${baseURL}${inbox}`);
  await expect(heading(b.page)).toHaveText(en.notFound.title);
  await expect(failedNotice(b.page)).toContainText(data.en.list);
  await expect(failedNotice(b.page).getByRole("button")).toHaveText([en.lists.retry, en.shopping.discard]);
  network.failing = false;
  await failedNotice(b.page).getByRole("button", { name: en.lists.retry }).click();
  await expect(failedNotice(b.page).getByRole("alert")).toContainText(en.shopping.refusedBecause.gone);
  await close();
});

for (const locale of ["en", "ar"] as const) {
  test(`large text at 360px keeps names readable and rows still, in ${locale}`, async ({ browser, baseURL }) => {
    const { b, inbox, close } = await setup(browser, baseURL!, locale);
    const { items } = data[locale];
    await b.page.setViewportSize({ width: 360, height: 740 });
    await b.page.goto(inbox);
    await loaded(b.page);
    const boxes = async (item: string) => ({
      name: (await row(b.page, item).locator("bdi").first().locator("..").boundingBox())!,
      main: (await tick(b.page, item).boundingBox())!,
      side: (await second(b.page, item).boundingBox())!,
    });
    const beside = (main: { x: number }, side: { x: number }) => (locale === "ar" ? side.x < main.x : side.x > main.x);
    for (const item of items) {
      const { main, side } = await boxes(item);
      expect(side.y, item).toBeLessThan(main.y + main.height / 2);
      expect(beside(main, side), item).toBe(true);
    }

    await b.page.evaluate(() => void (document.documentElement.style.fontSize = "200%"));
    for (const item of items) {
      // Room for a short word of the 32px text on one line.
      expect((await boxes(item)).name.width, item).toBeGreaterThanOrEqual(128);
    }
    await breakMarks(b.page);
    const before = await places(b.page);
    for (const item of items) {
      await tick(b.page, item).click();
      await expect(row(b.page, item)).toContainText(data[locale].m.shopping.notSaved);
      expect(await places(b.page), item).toEqual(before);
    }
    await close();
  });
}

for (const locale of ["en", "ar"] as const) {
  test(`the Unavailable button is beside the name at 320px, and below it with large text, in ${locale}`, async ({ browser, baseURL }) => {
    const { b, inbox, close } = await setup(browser, baseURL!, locale);
    const { items, m } = data[locale];
    await b.page.goto(inbox);
    await loaded(b.page);
    await breakMarks(b.page);
    const boxes = async (item: string) => ({
      main: (await tick(b.page, item).boundingBox())!,
      side: (await second(b.page, item).boundingBox())!,
    });

    for (const item of items) {
      const { main, side } = await boxes(item);
      expect(side.y, item).toBeLessThan(main.y + main.height / 2);
      expect(locale === "ar" ? side.x < main.x : side.x > main.x, item).toBe(true);
      expect(side.height, item).toBeGreaterThanOrEqual(44);
    }
    let before = await places(b.page);
    await second(b.page, items[0]).click();
    await expect(row(b.page, items[0])).toContainText(m.shopping.notSaved);
    expect(await places(b.page)).toEqual(before);

    await b.page.evaluate(() => void (document.documentElement.style.fontSize = "150%"));
    for (const item of items) {
      const { main, side } = await boxes(item);
      expect(side.y, item).toBeGreaterThanOrEqual(main.y + main.height - 1);
      expect(side.height, item).toBeGreaterThanOrEqual(44);
    }
    before = await places(b.page);
    await second(b.page, items[2]).click();
    await expect(row(b.page, items[2])).toContainText(m.shopping.notSaved);
    expect(await places(b.page)).toEqual(before);
    expect((await boxes(items[2])).side.height).toBeGreaterThanOrEqual(44);
    await close();
  });
}

test("another device's marks arrive without disturbing focus or an open question", async ({ browser, baseURL }) => {
  const { a, b, id, itemIds, inbox, sent, close } = await setup(browser, baseURL!);
  await a.page.goto(sent);
  await summary(a.page, en.sending.remove).click();
  await button(a.page, en.sending.removeConfirm).focus();
  await b.page.goto(inbox);
  await loaded(b.page);
  await summary(b.page, en.shopping.finish).click();
  await button(b.page, en.shopping.finishConfirm).focus();

  await elsewhere(id, itemIds[0], "bought");
  for (const page of [a.page, b.page]) await expect(main(page)).toContainText(progress("en", 1), soon);
  await expect(main(b.page).getByText(formatCount("en", 2, en.shopping.finishQuestion))).toBeVisible();
  await expect(button(b.page, en.shopping.finishConfirm)).toBeFocused();
  await expect(main(a.page).getByText(en.sending.removeSentQuestion)).toBeVisible();
  await expect(button(a.page, en.sending.removeConfirm)).toBeFocused();
  await close();
});

test("open views follow new lists: waiting first, then in progress, finished ones in History", async ({ browser, baseURL }) => {
  const { a, b, id, close } = await setup(browser, baseURL!);
  const names = (page: Page) => main(page).locator('a[href^="/inbox/list/"]');
  await b.page.goto("/");
  await expect(names(b.page)).toHaveCount(1);
  const history = await b.context.newPage();
  await history.goto("/inbox");
  await expect(main(history).getByText(en.inbox.emptyTitle)).toBeVisible();

  const finished = await makeSent(a, b, "Done one", ["Tea"]);
  await query('UPDATE "SentList" SET "finishedAt" = now() WHERE id = $1', [finished.id]);
  await expect(names(history)).toContainText(["Done one"], soon);
  await makeSent(a, b, "New one", ["Rice"], "waiting");
  await expect(names(b.page)).toContainText(["New one", data.en.list], soon);
  await expect(names(b.page)).toHaveCount(2);
  await expect(names(history)).toHaveCount(1);
  await query('UPDATE "SentList" SET "recipientRemovedAt" = now() WHERE id = $1', [id]);
  await expect(names(b.page)).toHaveCount(1, soon);
  await close();
});

test("the sender sees nothing more once the list is taken from them", async ({ browser, baseURL }) => {
  const { a, b, id, sent, inbox, close } = await setup(browser, baseURL!);
  const overview = await a.context.newPage();
  await overview.goto("/");
  await expect(main(overview).locator(`a[href="/sent/${id}"]`)).toBeVisible();
  await a.page.goto(sent);
  await loaded(a.page);
  // As ending the contact does.
  await query('UPDATE "SentList" SET "senderRemovedAt" = now() WHERE id = $1', [id]);
  await expect(a.page.getByRole("heading", { level: 1 })).toHaveText(en.notFound.title, soon);
  await expect(main(overview).locator(`a[href="/sent/${id}"]`)).toHaveCount(0, soon);
  await b.page.goto(inbox);
  await expect(tick(b.page, milk)).toBeVisible();
  await close();
});

test("open pages ask every few seconds, not while hidden and not after leaving", async ({ browser, baseURL }) => {
  // It waits through several polls.
  test.setTimeout(90_000);
  const { b, inbox, close } = await setup(browser, baseURL!);
  const asked: string[] = [];
  b.page.on("request", (request) => {
    if (request.url().includes("/api/shopping?")) asked.push(new URL(request.url()).search);
  });
  const wait = () => b.page.waitForTimeout(7_000);

  await b.page.goto(inbox);
  await expect.poll(() => asked.length, soon).toBeGreaterThanOrEqual(2);

  await visibility(b.page, "hidden");
  await loaded(b.page);
  let before = asked.length;
  await wait();
  expect(asked.length).toBe(before);

  await visibility(b.page, "visible"); // At once on return.
  await expect.poll(() => asked.length, { timeout: 2_000 }).toBe(before + 1);

  // The Lists page asks too, but only for itself.
  await navigate(b.page, en.lists.title);
  await expect(b.page).toHaveURL(`${baseURL}/`);
  await expect.poll(() => asked.at(-1), soon).toBe("?view=lists");
  before = asked.length;
  await expect.poll(() => asked.length, soon).toBeGreaterThan(before);
  expect(asked.slice(before).every((search) => search === "?view=lists")).toBe(true);

  await visibility(b.page, "hidden");
  await loaded(b.page);
  before = asked.length;
  await wait();
  expect(asked.length).toBe(before);
  await visibility(b.page, "visible");

  // A page with nothing to follow asks for nothing.
  await b.page.getByRole("navigation").locator('a[href="/lists/new"]').click();
  await expect(b.page).toHaveURL(`${baseURL}/lists/new`);
  await loaded(b.page);
  before = asked.length;
  await wait();
  expect(asked.length).toBe(before);
  await close();
});

const finishElsewhere = (listId: string) =>
  query('UPDATE "SentList" SET "finishedAt" = now(), version = version + 1 WHERE id = $1', [listId]);
const reopenElsewhere = (listId: string) =>
  query('UPDATE "SentList" SET "finishedAt" = NULL, version = version + 1 WHERE id = $1', [listId]);
const removeElsewhere = (listId: string) =>
  query('UPDATE "SentList" SET "recipientRemovedAt" = now(), version = version + 1 WHERE id = $1', [listId]);

const heading = (page: Page) => page.locator("main h1");

/** The refused mark of `item`, as told on a page other than its list's. */
async function expectRefused(page: Page, item: string, reason: "finished" | "gone", inbox: string) {
  const t = en.shopping;
  const notice = failedNotice(page);
  await expect(notice.getByRole("listitem")).toHaveCount(1);
  const alert = notice.getByRole("alert");
  await expect(alert).toContainText(item);
  await expect(alert).toContainText(`${t.listNotSaved} ${data.en.list}`);
  await expect(alert).toContainText(t.refusedBecause[reason]);
  const link = notice.getByRole("link", { name: data.en.list });
  if (reason === "gone") await expect(link).toHaveCount(0);
  else await expect(link).toHaveAttribute("href", inbox);
  // It cannot be sent again.
  await expect(notice.getByRole("button")).toHaveText([en.lists.dismiss]);
  await expect.poll(() => warnsOnLeave(page)).toBe(false);
}

for (const [reason, change] of [["finished", finishElsewhere], ["gone", removeElsewhere]] as const) {
  test(`a mark refused as ${reason} while on another page is told there, and can be dismissed`, async ({ browser, baseURL }) => {
    const { b, id, inbox, close } = await setup(browser, baseURL!);
    await b.page.goto(inbox);
    await loaded(b.page);
    const held = await holdMarks(b.page);
    await tick(b.page, milk).click();
    await expect.poll(() => held.length).toBe(1);
    await navigate(b.page, en.lists.title);
    await expect(b.page).toHaveURL(`${baseURL}/`);
    await change(id);
    await held[0].continue();

    await expectRefused(b.page, milk, reason, inbox);
    expect(await saved(id)).toEqual([null, null, null]);
    await failedNotice(b.page).getByRole("button", { name: en.lists.dismiss }).click();
    await expect(failedNotice(b.page)).toHaveCount(0);
    await expect(heading(b.page)).toBeFocused();
    await close();
  });

  test(`a retry from the notice that is refused as ${reason} is told in the notice`, async ({ browser, baseURL }) => {
    const { b, id, inbox, close } = await setup(browser, baseURL!);
    await b.page.goto(inbox);
    await loaded(b.page);
    const network = await breakMarks(b.page);
    await tick(b.page, milk).click();
    await expect(row(b.page, milk)).toContainText(en.shopping.notSaved);
    await navigate(b.page, en.lists.title);
    await expect(b.page).toHaveURL(`${baseURL}/`);
    await change(id);
    network.failing = false;
    await failedNotice(b.page).getByRole("button", { name: en.lists.retry }).click();

    await expectRefused(b.page, milk, reason, inbox);
    expect(await saved(id)).toEqual([null, null, null]);
    await failedNotice(b.page).getByRole("button", { name: en.lists.dismiss }).click();
    await expect(failedNotice(b.page)).toHaveCount(0);
    await close();
  });
}

test("a refused mark is forgotten when someone else is signed in", async ({ browser, baseURL }) => {
  const { a, b, id, inbox, close } = await setup(browser, baseURL!);
  await b.page.goto(inbox);
  await loaded(b.page);
  const held = await holdMarks(b.page);
  await tick(b.page, milk).click();
  await expect.poll(() => held.length).toBe(1);
  await navigate(b.page, en.lists.title);
  await expect(b.page).toHaveURL(`${baseURL}/`);
  await removeElsewhere(id);
  await held[0].continue();
  await expect(failedNotice(b.page)).toContainText(en.shopping.refusedBecause.gone);

  await b.context.addCookies([{ name: "session", value: a.token, url: baseURL! }]);
  await navigate(b.page, en.profile.title);
  await switchLanguage(b.page, "ar");
  await expect(b.page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(b.page.getByRole("region", { name: ar.shopping.listNotSaved })).toHaveCount(0);
  await expect(b.page.getByText(milk)).toHaveCount(0);
  await close();
});

test("the finished list's own page tells of the refused mark until it is reopened on another device", async ({ browser, baseURL }) => {
  const { b, id, inbox, close } = await setup(browser, baseURL!);
  await b.page.goto(inbox);
  await loaded(b.page);
  const held = await holdMarks(b.page);
  await tick(b.page, milk).click();
  await expect.poll(() => held.length).toBe(1);
  await navigate(b.page, en.lists.title);
  await expect(b.page).toHaveURL(`${baseURL}/`);
  await finishElsewhere(id);
  await held[0].continue();
  await expect(failedNotice(b.page)).toBeVisible();

  // On the list's page the message takes the place of the notice.
  await failedNotice(b.page).getByRole("link", { name: data.en.list }).click();
  await expect(b.page).toHaveURL(`${baseURL}${inbox}`);
  await expect(main(b.page).getByRole("alert")).toHaveText(en.shopping.errors.refused);
  await expect(failedNotice(b.page)).toHaveCount(0);
  await expect(button(b.page, en.shopping.reopen)).toBeVisible(soon);

  await reopenElsewhere(id);
  await expect(tick(b.page, milk)).toBeVisible(soon);
  await expect(main(b.page).getByText(en.shopping.errors.refused)).toHaveCount(0);
  // Gone for good, not only hidden while on this page.
  await navigate(b.page, en.lists.title);
  await expect(b.page).toHaveURL(`${baseURL}/`);
  await expect(failedNotice(b.page)).toHaveCount(0);
  await close();
});

test("a refusal that is old news when the reopened list is opened is not shown", async ({ browser, baseURL }) => {
  const { b, id, inbox, close } = await setup(browser, baseURL!);
  await b.page.goto(inbox);
  await loaded(b.page);
  const held = await holdMarks(b.page);
  await tick(b.page, milk).click();
  await expect.poll(() => held.length).toBe(1);
  await navigate(b.page, en.lists.title);
  await expect(b.page).toHaveURL(`${baseURL}/`);
  await finishElsewhere(id);
  await held[0].continue();
  await expect(failedNotice(b.page)).toBeVisible();

  await reopenElsewhere(id);
  await failedNotice(b.page).getByRole("link", { name: data.en.list }).click();
  await expect(b.page).toHaveURL(`${baseURL}${inbox}`);
  await expect(tick(b.page, milk)).toBeVisible();
  await expect(main(b.page).getByText(en.shopping.errors.refused)).toHaveCount(0, soon);
  await navigate(b.page, en.lists.title);
  await expect(b.page).toHaveURL(`${baseURL}/`);
  await expect(failedNotice(b.page)).toHaveCount(0);
  await close();
});

test("asking and marking work without AbortSignal.any and AbortSignal.timeout", async ({ browser, baseURL }) => {
  const { b, id, itemIds, inbox, close } = await setup(browser, baseURL!);
  await b.context.addInitScript(() => {
    const signal = AbortSignal as unknown as Record<string, unknown>;
    delete signal.any;
    delete signal.timeout;
  });
  const errors: Error[] = [];
  b.page.on("pageerror", (error) => errors.push(error));
  await b.page.goto(inbox);
  expect(await b.page.evaluate(() => ["any" in AbortSignal, "timeout" in AbortSignal])).toEqual([false, false]);
  await loaded(b.page);

  await tick(b.page, milk).click();
  await expect.poll(() => saved(id)).toEqual(["bought", null, null]);
  await expect(main(b.page).getByText(en.shopping.saving)).toHaveCount(0);
  await expect(row(b.page, milk)).not.toContainText(en.shopping.notSaved);
  await elsewhere(id, itemIds[2], "unavailable");
  await expect(second(b.page, bread)).toHaveAttribute("aria-pressed", "true", soon);
  expect(errors).toEqual([]);
  await close();
});

test("a poll after the session ran out leads to sign-in", async ({ browser, baseURL }) => {
  const { b, inbox, close } = await setup(browser, baseURL!);
  await b.page.goto(inbox);
  await loaded(b.page);
  await query('DELETE FROM "Session" WHERE "userId" = $1', [b.userId]);
  await expect(b.page).toHaveURL(/\/sign-in/, soon);
  await close();
});

test("a poll after the session ran out waits for a failed mark to be dealt with", async ({ browser, baseURL }) => {
  const { b, id, inbox, close } = await setup(browser, baseURL!);
  await b.page.goto(inbox);
  await loaded(b.page);
  await breakMarks(b.page);
  await tick(b.page, milk).click();
  await expect(row(b.page, milk)).toContainText(en.shopping.notSaved);

  const statuses: number[] = [];
  b.page.on("response", (response) => {
    if (response.url().includes("/api/shopping?")) statuses.push(response.status());
  });
  await query('DELETE FROM "Session" WHERE "userId" = $1', [b.userId]);
  await expect.poll(() => statuses, soon).toContain(401);
  await b.page.waitForTimeout(7_000);
  await expect(b.page).toHaveURL(`${baseURL}${inbox}`);
  await expect(row(b.page, milk)).toContainText(en.shopping.notSaved);
  expect(await warnsOnLeave(b.page)).toBe(true);
  // It stops asking.
  expect(statuses.filter((status) => status === 401)).toHaveLength(1);

  await button(b.page, en.shopping.discard).click();
  await expect(b.page).toHaveURL(/\/sign-in/, soon);
  expect(await saved(id)).toEqual([null, null, null]);
  await close();
});

test("the list page's Try again and Discard leave the focus on the heading", async ({ browser, baseURL }) => {
  const { b, id, inbox, close } = await setup(browser, baseURL!);
  await b.page.goto(inbox);
  await loaded(b.page);
  const network = await breakMarks(b.page);
  const retry = button(b.page, en.lists.retry);

  // The buttons go while the mark is sent again, also if it then fails.
  await tick(b.page, milk).click();
  await retry.focus();
  await b.page.keyboard.press("Enter");
  await expect(heading(b.page)).toBeFocused();
  await expect(retry).toBeVisible();
  await expect(heading(b.page)).toBeFocused();

  network.failing = false;
  await retry.click();
  await expect(retry).toHaveCount(0);
  await expect(heading(b.page)).toBeFocused();
  await expect.poll(() => saved(id)).toEqual(["bought", null, null]);

  network.failing = true;
  await tick(b.page, bread).click();
  await button(b.page, en.shopping.discard).focus();
  await b.page.keyboard.press("Enter");
  await expect(button(b.page, en.shopping.discard)).toHaveCount(0);
  await expect(heading(b.page)).toBeFocused();
  await close();
});

for (const locale of ["en", "ar"] as const) {
  test(`failed marks move no row with no amount or a long one at 320px, in ${locale}`, async ({ browser, baseURL }) => {
    const { b, itemIds, inbox, close } = await setup(browser, baseURL!, locale);
    const [first, , last] = data[locale].items;
    await query(`UPDATE "SentItem" SET quantity = 99999.999, unit = 'bottle' WHERE id = $1`, [itemIds[0]]);
    await b.page.goto(inbox);
    await loaded(b.page);
    await breakMarks(b.page);
    const before = await places(b.page);
    // The last one has no amount.
    for (const item of [last, first]) {
      await tick(b.page, item).click();
      await expect(row(b.page, item)).toContainText(data[locale].m.shopping.notSaved);
      expect(await places(b.page), item).toEqual(before);
    }
    await expectLayout(b.page, locale);
    await close();
  });
}
