import { expect, test, type Browser, type Page, type Route } from "@playwright/test";
import { randomUUID } from "node:crypto";

import { ar } from "../src/i18n/messages/ar";
import { en } from "../src/i18n/messages/en";
import { createSession, openFromProfile, query, setLocale, signIn, signInOnPage, switchLanguage, toTabs } from "./helpers";

// What is not saved yet: kept for its owner only, and asked about on signing out.

const t = en.lists;

async function open(browser: Browser, baseURL: string, js = true) {
  const context = await browser.newContext({ baseURL, javaScriptEnabled: js });
  await setLocale(context, baseURL, "en");
  const user = await signIn(context, baseURL);
  const page = await context.newPage();
  await page.setViewportSize({ width: 320, height: 640 });
  const listId = randomUUID();
  await query('INSERT INTO "GroceryList" (id, "ownerId", name, "updatedAt") VALUES ($1, $2, $3, now())', [listId, user.userId, "Weekly"]);
  return { ...user, context, page, listId };
}

const stored = async (userId: string) =>
  (await query<{ name: string }>(
    `SELECT i.name FROM "ListItem" i JOIN "GroceryList" l ON l.id = i."listId"
     WHERE l."ownerId" = $1 ORDER BY i."createdAt", i.id`, [userId])).map((r) => r.name);
const sessions = (userId: string) => query('SELECT 1 FROM "Session" WHERE "userId" = $1', [userId]);
const endSessions = (userId: string) => query('DELETE FROM "Session" WHERE "userId" = $1', [userId]);

const main = (page: Page) => page.getByRole("main");
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const input = (page: Page) => page.locator("#add-name");
const notice = (page: Page, m = en) => page.getByRole("region", { name: m.lists.notSavedTitle, exact: true });
const signedOutNotice = (page: Page, m = en) => page.getByRole("status").filter({ hasText: m.signIn.unsaved });
const tab = (page: Page, href: string) => page.getByRole("navigation").locator(`a[href="${href}"]`);
const warnsOnLeave = (page: Page) =>
  page.evaluate(() => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });

async function add(page: Page, name: string) {
  await input(page).fill(name);
  await input(page).press("Enter");
}

/** Server actions wait until let go. */
async function holdActions(page: Page) {
  const held: Route[] = [];
  await page.route("**/*", (route) =>
    route.request().headers()["next-action"] ? void held.push(route) : route.fallback());
  return {
    held,
    next: async () => {
      await expect.poll(() => held.length).toBeGreaterThan(0);
      return held.shift()!;
    },
    stop: () => page.unrouteAll({ behavior: "ignoreErrors" }),
  };
}

/** A failed add of "Secret eggs", then the list page is left for Inbox. */
async function failAdd(page: Page, listId: string) {
  await page.goto(`/lists/${listId}`, { waitUntil: "networkidle" });
  const actions = await holdActions(page);
  await add(page, "Secret eggs");
  const request = await actions.next();
  await openFromProfile(page, "/inbox");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(en.inbox.title);
  await request.abort();
  await expect(notice(page)).toContainText("Secret eggs");
  await actions.stop();
}

test("a tap on Add before the page is interactive and one after add one item", async ({ browser, baseURL }) => {
  const { context, page, userId, listId } = await open(browser, baseURL!);
  // The scripts arrive late.
  const scripts: Route[] = [];
  let slow = true;
  await page.route("**/_next/static/**/*.js", (route) => (slow ? void scripts.push(route) : route.continue()));
  // The answer to the first tap never arrives, though the server does the work.
  let sent = 0;
  await page.route(`**/lists/${listId}`, async (route) => {
    // Only the form that the browser itself sends.
    const request = route.request();
    if (request.method() !== "POST" || request.headers()["next-action"]) return route.fallback();
    sent += 1;
    await route.fetch();
    // "No content": the browser stays on the page it has.
    await route.fulfill({ status: 204 });
  });

  await page.goto(`/lists/${listId}`, { waitUntil: "commit" });
  await input(page).fill("Milk");
  await button(page, t.add).click({ noWaitAfter: true });
  await expect.poll(() => stored(userId)).toEqual(["Milk"]);
  slow = false;
  for (const route of scripts) await route.continue();
  await page.waitForFunction(() => {
    const form = document.querySelector("#add-name")?.closest("form");
    return Boolean(form && Object.keys(form).some((key) => key.startsWith("__reactProps")));
  });

  const answered = page.waitForResponse((r) => Boolean(r.request().headers()["next-action"]));
  await input(page).fill("Milk");
  await button(page, t.add).click({ noWaitAfter: true });
  await answered;
  expect(sent).toBe(1);
  expect(await stored(userId)).toEqual(["Milk"]);
  await context.close();
});

test("two equal items added on purpose are both kept, also after going back", async ({ browser, baseURL }) => {
  const { context, page, userId, listId } = await open(browser, baseURL!);
  await page.goto(`/lists/${listId}`, { waitUntil: "networkidle" });
  await add(page, "Milk");
  await expect.poll(() => stored(userId)).toHaveLength(1);
  await add(page, "Milk");
  await expect.poll(() => stored(userId)).toHaveLength(2);
  await openFromProfile(page, "/inbox");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(en.inbox.title);
  // To Profile, then to the list.
  await page.goBack();
  await expect(page).toHaveURL(`${baseURL}/profile`);
  // The list was left by its arrow, as it has no tabs.
  await page.goBack();
  await expect(page).toHaveURL(`${baseURL}/`);
  await page.goBack();
  await expect(page).toHaveURL(`${baseURL}/lists/${listId}`);
  await add(page, "Milk");
  await expect.poll(() => stored(userId)).toEqual(["Milk", "Milk", "Milk"]);
  await context.close();
});

test("signing out does not wait behind an add on a stalled connection", async ({ browser, baseURL }) => {
  const { context, page, userId, listId } = await open(browser, baseURL!);
  await page.goto(`/lists/${listId}`, { waitUntil: "networkidle" });
  const actions = await holdActions(page);
  await add(page, "Stuck");
  await actions.next();
  await toTabs(page);
  await tab(page, "/profile").click();
  await button(page, en.profile.signOut).click();
  await expect(main(page).getByRole("alert")).toContainText(en.profile.unsaved);
  await expect(main(page).getByRole("alert")).toBeFocused();
  await button(page, en.profile.signOutAnyway).click();
  // The add was never let go.
  await expect(page).toHaveURL(`${baseURL}/sign-in`, { timeout: 5_000 });
  expect(await sessions(userId)).toEqual([]);
  await expect(signedOutNotice(page)).toHaveCount(0);
  expect(await warnsOnLeave(page)).toBe(false);
  expect(await stored(userId)).toEqual([]);
  await context.close();
});

test("cancelling the question keeps everything", async ({ browser, baseURL }) => {
  const { context, page, userId, listId } = await open(browser, baseURL!);
  await failAdd(page, listId);
  await tab(page, "/profile").click();
  let asked = 0;
  page.on("request", (r) => void (r.url().endsWith("/api/sign-out") && asked++));
  await button(page, en.profile.signOut).click();
  await button(page, en.profile.staySignedIn).click();
  await expect(main(page).getByText(en.profile.unsaved)).toHaveCount(0);
  expect(asked).toBe(0);
  expect(await sessions(userId)).toHaveLength(1);
  await expect(notice(page)).toContainText("Secret eggs");
  expect(await warnsOnLeave(page)).toBe(true);
  await notice(page).getByRole("button", { name: t.retry }).click();
  await expect.poll(() => stored(userId)).toEqual(["Secret eggs"]);
  await context.close();
});

test("a sign-out that fails says so and keeps everything", async ({ browser, baseURL }) => {
  const { context, page, userId, listId } = await open(browser, baseURL!);
  await failAdd(page, listId);
  await tab(page, "/profile").click();
  for (const fail of [(route: Route) => route.abort(), (route: Route) => route.fulfill({ status: 503, body: "{}" })]) {
    await page.route("**/api/sign-out", fail);
    await button(page, en.profile.signOut).click();
    await button(page, en.profile.signOutAnyway).click();
    await expect(main(page).getByRole("alert")).toHaveText(en.profile.signOutFailed);
    await expect(button(page, en.profile.signOut)).toBeEnabled();
    await expect(notice(page)).toContainText("Secret eggs");
    await page.unroute("**/api/sign-out");
  }
  expect(await sessions(userId)).toHaveLength(1);
  await context.close();
});

test("with nothing unsaved, signing out does not ask", async ({ browser, baseURL }) => {
  const { context, page, userId } = await open(browser, baseURL!);
  await page.goto("/profile", { waitUntil: "networkidle" });
  await button(page, en.profile.signOut).click();
  await expect(page).toHaveURL(`${baseURL}/sign-in`);
  expect(await sessions(userId)).toEqual([]);
  await context.close();
});

test("signing out works without JavaScript, from profile and from welcome", async ({ browser, baseURL }) => {
  const { context, page, userId } = await open(browser, baseURL!, false);
  await page.goto("/profile");
  await button(page, en.profile.signOut).click();
  await expect(page).toHaveURL(`${baseURL}/sign-in`);
  expect(await sessions(userId)).toEqual([]);

  const nameless = await createSession(null);
  await context.addCookies([{ name: "session", value: nameless.token, url: baseURL! }]);
  await page.goto("/welcome");
  await button(page, en.profile.signOut).click();
  await expect(page).toHaveURL(`${baseURL}/sign-in`);
  expect(await sessions(nameless.userId)).toEqual([]);
  await context.close();
});

test("a failed add survives expiry, another tab, the other language and signing in again", async ({ browser, baseURL }) => {
  const { context, page, userId, phone, listId } = await open(browser, baseURL!);
  await failAdd(page, listId);
  await endSessions(userId);
  await tab(page, "/profile").click();
  await expect(page).toHaveURL(/\/sign-in/);
  // Said, without saying what.
  await expect(signedOutNotice(page)).toBeVisible();
  await expect(notice(page)).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("Secret eggs");

  await switchLanguage(page, "ar");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(signedOutNotice(page, ar)).toBeVisible();
  await signInOnPage(page, phone, ar.signIn);

  await expect(notice(page, ar)).toContainText("Secret eggs");
  expect(await warnsOnLeave(page)).toBe(true);
  expect(await stored(userId)).toEqual([]);
  await notice(page, ar).getByRole("button", { name: ar.lists.retry }).click();
  await expect.poll(() => stored(userId)).toEqual(["Secret eggs"]);
  await expect(notice(page, ar)).toHaveCount(0);
  await context.close();
});

test("an add made after the session ran out is kept and saved after signing in", async ({ browser, baseURL }) => {
  const { context, page, userId, phone, listId } = await open(browser, baseURL!);
  await page.goto(`/lists/${listId}`, { waitUntil: "networkidle" });
  await endSessions(userId);
  await add(page, "Secret eggs");
  await expect(page).toHaveURL(/\/sign-in\?next=%2Flists%2F/);
  await expect(signedOutNotice(page)).toBeVisible();
  await expect(page.locator("body")).not.toContainText("Secret eggs");
  await signInOnPage(page, phone, en.signIn);

  await expect(page).toHaveURL(`${baseURL}/lists/${listId}`);
  await expect(main(page).getByRole("alert")).toContainText("Secret eggs");
  await expect(main(page).getByRole("alert")).toContainText(t.errors.signedOut);
  await button(page, t.retry).click();
  await expect.poll(() => stored(userId)).toEqual(["Secret eggs"]);
  await expect(main(page).getByRole("alert")).toHaveCount(0);
  await context.close();
});

test("someone else signing in on the page gets nothing, and it is gone for good", async ({ browser, baseURL }) => {
  const { context, page, userId, phone, listId } = await open(browser, baseURL!);
  await failAdd(page, listId);
  await endSessions(userId);
  await tab(page, "/profile").click();
  await expect(signedOutNotice(page)).toBeVisible();

  const other = await createSession();
  let actions = "";
  page.on("request", (r) => void (actions += r.headers()["next-action"] ? (r.postData() ?? "") : ""));
  await signInOnPage(page, other.phone, en.signIn);
  await expect(notice(page)).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("Secret eggs");
  await expect.poll(() => warnsOnLeave(page)).toBe(false);
  expect(actions).not.toContain("Secret eggs");

  // Nor is it back for its owner.
  await tab(page, "/profile").click();
  await button(page, en.profile.signOut).click();
  await expect(page).toHaveURL(`${baseURL}/sign-in`);
  await signInOnPage(page, phone, en.signIn);
  await expect(notice(page)).toHaveCount(0);
  await expect.poll(() => warnsOnLeave(page)).toBe(false);
  expect(await stored(userId)).toEqual([]);
  expect(await stored(other.userId)).toEqual([]);
  await context.close();
});

/** A household of two with one item, on whose list page the first one is. */
async function household(browser: Browser, baseURL: string) {
  const user = await open(browser, baseURL);
  const other = await createSession("Omar");
  const id = randomUUID();
  const list = randomUUID();
  await query('INSERT INTO "Household" (id, name) VALUES ($1, $2)', [id, "Home"]);
  for (const member of [user, other]) {
    await query('INSERT INTO "HouseholdMember" ("userId", "householdId") VALUES ($1, $2)', [member.userId, id]);
  }
  await query('INSERT INTO "GroceryList" (id, "householdId", name, "updatedAt") VALUES ($1, $2, $3, now())', [list, id, "Shared"]);
  await query('INSERT INTO "ListItem" (id, "listId", name) VALUES ($1, $2, $3)', [randomUUID(), list, "Milk"]);
  await user.page.goto(`/household/lists/${list}`, { waitUntil: "networkidle" });
  const mark = async () => (await query<{ mark: string | null }>('SELECT mark FROM "ListItem" WHERE "listId" = $1', [list]))[0].mark;
  const tick = user.page.locator("button[aria-pressed]").first();
  return { ...user, other, list, mark, tick };
}

async function failMark(page: Page, tick: ReturnType<Page["locator"]>) {
  await page.route("**/api/household", (route) => (route.request().method() === "POST" ? route.abort() : route.fallback()));
  await tick.click();
  await expect(main(page)).toContainText(en.shopping.notSaved);
  await page.unroute("**/api/household");
}
const markNotice = (page: Page) => page.getByRole("region", { name: en.shopping.listNotSaved });

test("a failed mark survives expiry and signing in again", async ({ browser, baseURL }) => {
  const { context, page, userId, phone, mark, tick } = await household(browser, baseURL!);
  await failMark(page, tick);
  // Back to the tabs while still signed in.
  await toTabs(page);
  await endSessions(userId);
  await tab(page, "/profile").click();
  await expect(signedOutNotice(page)).toBeVisible();
  await expect(markNotice(page)).toHaveCount(0);
  await signInOnPage(page, phone, en.signIn);
  await markNotice(page).getByRole("button", { name: t.retry }).click();
  await expect.poll(mark).toBe("bought");
  await context.close();
});

test("a mark is not saved for someone who has signed in since, though they may mark", async ({ browser, baseURL }) => {
  const { context, page, other, mark, tick } = await household(browser, baseURL!);
  await failMark(page, tick);
  // As if in another tab of the same browser.
  await context.addCookies([{ name: "session", value: other.token, url: baseURL! }]);
  const answered = page.waitForResponse((r) => r.url().endsWith("/api/household") && r.request().method() === "POST");
  await main(page).getByRole("button", { name: t.retry, exact: true }).click();
  expect((await answered).status()).toBe(401);
  expect(await mark()).toBeNull();
  await context.close();
});

test("signed in already, /sign-in goes to a safe next page only", async ({ page, context, baseURL }) => {
  await setLocale(context, baseURL!, "en");
  await signIn(context, baseURL!);
  for (const next of ["/inbox", "/lists/x?a=1#b", "/contacts"]) {
    await page.goto(`/sign-in?next=${encodeURIComponent(next)}`);
    await expect(page).toHaveURL(`${baseURL}${next}`);
  }
  for (const next of ["//example.com", "https://example.com/", "/\\example.com", "/.//example.com", "javascript:alert(1)", "/sign-in", "/welcome", "inbox", "/\t/example.com", "//["]) {
    await page.goto(`/sign-in?next=${encodeURIComponent(next)}`);
    await expect(page, next).toHaveURL(`${baseURL}/`);
  }
  await page.goto("/sign-in?next=/inbox&next=/profile");
  await expect(page).toHaveURL(`${baseURL}/`);
  await page.goto("/sign-in");
  await expect(page).toHaveURL(`${baseURL}/`);
});

// A phone that is shared: A leaves changes unsaved in one tab, and B signs in
// in another.

/** Where the first tab is when it finds out, and the taps that lead there. */
const pages: Record<string, (ids: { second: string; shared: string }) => string[]> = {
  "a household list, not found for B": () => [],
  "a list, not found for B": ({ second }) => ["/", `/lists/${second}`],
  lists: () => ["/"],
  "new list": () => ["/lists/new"],
  inbox: () => ["/profile", "/inbox"],
  household: () => ["/profile", "/household"],
  profile: () => ["/profile"],
  contacts: () => ["/profile", "/contacts"],
  sent: () => ["/profile", "/inbox", "/sent"],
  send: ({ second }) => ["/", `/lists/${second}`, `/lists/${second}/send`],
};
const secrets = ["Secret eggs", "Secret weekly", "Secret shared", "Secret milk", "Secret party"];

/** A failed add and a failed mark of A, then on to the page of `name`. */
async function leftUnsaved(browser: Browser, baseURL: string, name: string) {
  const user = await open(browser, baseURL);
  const { page, userId, listId } = user;
  const [second, shared, home] = [randomUUID(), randomUUID(), randomUUID()];
  await query('UPDATE "GroceryList" SET name = $2 WHERE id = $1', [listId, "Secret weekly"]);
  await query('INSERT INTO "GroceryList" (id, "ownerId", name, "updatedAt") VALUES ($1, $2, $3, now())', [second, userId, "Secret party"]);
  await query('INSERT INTO "ListItem" (id, "listId", name) VALUES ($1, $2, $3)', [randomUUID(), second, "Bread"]);
  await query('INSERT INTO "Household" (id, name) VALUES ($1, $2)', [home, "Home"]);
  await query('INSERT INTO "HouseholdMember" ("userId", "householdId") VALUES ($1, $2)', [userId, home]);
  await query('INSERT INTO "GroceryList" (id, "householdId", name, "updatedAt") VALUES ($1, $2, $3, now())', [shared, home, "Secret shared"]);
  await query('INSERT INTO "ListItem" (id, "listId", name) VALUES ($1, $2, $3)', [randomUUID(), shared, "Secret milk"]);

  await failAdd(page, listId);
  await page.locator('nav a[href="/"]').click();
  await page.locator(`a[href="/household/lists/${shared}"]`).click();
  await failMark(page, page.locator("button[aria-pressed]").first());
  const steps = pages[name]({ second, shared });
  // The list's page has no tabs: by its arrow first.
  if (steps.length && steps[0] !== "/") await toTabs(page);
  for (const href of steps) {
    await page.locator(`a[href="${href}"]`).first().click();
    await expect(page).toHaveURL(`${baseURL}${href}`);
    await page.waitForLoadState("networkidle");
  }
  const path = steps.at(-1) ?? `/household/lists/${shared}`;
  const onOwnPage = steps.length === 0;
  return { ...user, shared, path, onOwnPage };
}

/** Tries the mark again, which finds the session gone, and follows "Sign in". */
async function retryThenSignIn(page: Page, onOwnPage: boolean, beforeSignIn?: () => Promise<unknown>) {
  const where = onOwnPage ? main(page) : markNotice(page);
  const refused = page.waitForResponse((r) => r.url().includes("/api/household") && r.request().method() === "POST");
  await where.getByRole("button", { name: t.retry, exact: true }).click();
  expect((await refused).status()).toBe(401);
  await button(page, en.signIn.title).waitFor();
  await beforeSignIn?.();
  await button(page, en.signIn.title).click();
}

for (const name of Object.keys(pages)) {
  test(`B gets nothing of A's on the way to ${name}`, async ({ browser, baseURL }) => {
    const { context, page, userId, shared, path, onOwnPage } = await leftUnsaved(browser, baseURL!, name);
    await endSessions(userId);
    const other = await createSession();
    const second = await context.newPage();
    await second.goto("/sign-in");
    await signInOnPage(second, other.phone, en.signIn);

    const sent: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST") sent.push(`${new URL(r.url()).pathname} ${r.headers()["next-action"] ? "action " : ""}${r.postData() ?? ""}`);
    });
    // Everything that is put into the page from the tap on "Sign in" on.
    const watch = () =>
      page.evaluate((secrets) => {
      const seen: string[] = [];
      Object.assign(window, { seen });
      const look = (text: string | null) =>
        void seen.push(...secrets.filter((secret) => text?.includes(secret)));
      new MutationObserver((changes) => {
        for (const change of changes) {
          // Not the tab's title: it is the old page's own, which the router puts
          // back for a moment on the way to "not found".
          if (change.type === "childList") change.addedNodes.forEach((node) => node.nodeName !== "TITLE" && look(node.textContent));
          else if (change.type === "characterData") look(change.target.textContent);
          else look((change.target as Element).getAttribute(change.attributeName!));
        }
      }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
    }, secrets);

    await retryThenSignIn(page, onOwnPage, watch);
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(1_500);
    await expect(page).toHaveURL(`${baseURL}${path}`);
    await expect(notice(page)).toHaveCount(0);
    await expect(markNotice(page)).toHaveCount(0);
    await expect(button(page, en.signIn.title)).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual([]);
    expect(await warnsOnLeave(page)).toBe(false);

    // Only the refused mark went out, and nothing was saved for anyone.
    expect(sent.filter((request) => !request.startsWith("/api/household "))).toEqual([]);
    for (const secret of secrets) expect(sent.join()).not.toContain(secret);
    expect(await stored(userId)).toEqual(["Bread"]);
    expect(await stored(other.userId)).toEqual([]);
    expect(await query('SELECT mark FROM "ListItem" WHERE "listId" = $1', [shared])).toEqual([{ mark: null }]);

    // Signing out does not ask B about them.
    await tab(page, "/profile").click();
    await button(page, en.profile.signOut).click();
    await expect(page).toHaveURL(`${baseURL}/sign-in`);
    // The one of the second tab is gone; createSession had made another.
    expect(await sessions(other.userId)).toHaveLength(1);
    await context.close();
  });

  test(`A gets both notices back after signing in again, from ${name}`, async ({ browser, baseURL }) => {
    const { context, page, userId, phone, path, onOwnPage } = await leftUnsaved(browser, baseURL!, name);
    await endSessions(userId);
    await retryThenSignIn(page, onOwnPage);
    await expect(page).toHaveURL(/\/sign-in/);
    await expect(signedOutNotice(page)).toBeVisible();
    await expect(notice(page)).toHaveCount(0);
    await expect(markNotice(page)).toHaveCount(0);
    await signInOnPage(page, phone, en.signIn);
    await expect(page).toHaveURL(`${baseURL}${path}`);
    await expect(notice(page)).toContainText("Secret eggs");
    if (onOwnPage) await expect(main(page).getByRole("button", { name: t.retry, exact: true })).toBeVisible();
    else await expect(markNotice(page)).toContainText("Secret shared");
    expect(await warnsOnLeave(page)).toBe(true);
    await context.close();
  });
}

test("the focus stays on Sign out after each answer to the question", async ({ browser, baseURL }) => {
  const { context, page, listId } = await open(browser, baseURL!);
  await failAdd(page, listId);
  await tab(page, "/profile").click();
  const signOut = button(page, en.profile.signOut);

  await signOut.click();
  await button(page, en.profile.staySignedIn).press("Enter");
  await expect(signOut).toBeFocused();

  const held: Route[] = [];
  await page.route("**/api/sign-out", (route) => void held.push(route));
  for (const failed of [true, false]) {
    await signOut.click();
    await button(page, en.profile.signOutAnyway).press("Enter");
    await expect.poll(() => held.length).toBe(1);
    // While it is on its way.
    await expect(signOut).toBeFocused();
    if (failed) {
      await held.pop()!.abort();
      await expect(main(page).getByRole("alert")).toHaveText(en.profile.signOutFailed);
      await expect(signOut).toBeFocused();
    } else {
      await held.pop()!.continue();
      await expect(page).toHaveURL(`${baseURL}/sign-in`);
    }
  }
  await context.close();
});
