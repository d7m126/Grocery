import { expect, test, type Browser, type Page, type Route } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";

import { en } from "../src/i18n/messages/en";
import { createSession, openFromProfile, query, setLocale, signIn, signInOnPage, tokenHash, toTabs } from "./helpers";

// One phone, A then B: what A's open tab shows once B is signed in.

const t = en.lists;
const secrets = ["Secret weekly", "Secret bread", "Secret Friend", "Secret home", "Secret shared", "Secret milk", "Secret eggs"];

const main = (page: Page) => page.getByRole("main");
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const notice = (page: Page) => page.getByRole("region", { name: t.notSavedTitle, exact: true });
const markNotice = (page: Page) => page.getByRole("region", { name: en.shopping.listNotSaved });
const warnsOnLeave = (page: Page) =>
  page.evaluate(() => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });

async function go(page: Page, baseURL: string, href: string) {
  // /contacts, /household and /inbox are reached through Profile.
  if (href === "/contacts" || href === "/household" || href === "/inbox") await openFromProfile(page, href);
  else {
    // A list page has no tabs.
    if (href === "/profile") await toTabs(page);
    await page.locator(`a[href="${href}"]`).first().click();
  }
  await expect(page).toHaveURL(`${baseURL}${href}`);
  await page.waitForLoadState("networkidle");
}

/** A, with a list, a contact and a household with a list of two items. */
async function start(browser: Browser, baseURL: string) {
  const context = await browser.newContext({ baseURL });
  await setLocale(context, baseURL, "en");
  const a = await signIn(context, baseURL);
  const friend = await createSession("Secret Friend");
  const [own, home, shared] = [randomUUID(), randomUUID(), randomUUID()];
  await query('INSERT INTO "Contact" ("userAId", "userBId") VALUES ($1, $2)', [a.userId, friend.userId].sort());
  await query('INSERT INTO "GroceryList" (id, "ownerId", name, "updatedAt") VALUES ($1, $2, $3, now())', [own, a.userId, "Secret weekly"]);
  await query('INSERT INTO "ListItem" (id, "listId", name) VALUES ($1, $2, $3)', [randomUUID(), own, "Secret bread"]);
  await query('INSERT INTO "Household" (id, name) VALUES ($1, $2)', [home, "Secret home"]);
  await query('INSERT INTO "HouseholdMember" ("userId", "householdId") VALUES ($1, $2)', [a.userId, home]);
  await query('INSERT INTO "GroceryList" (id, "householdId", name, "updatedAt") VALUES ($1, $2, $3, now())', [shared, home, "Secret shared"]);
  for (const name of ["Secret milk", "Secret bread"]) {
    await query('INSERT INTO "ListItem" (id, "listId", name) VALUES ($1, $2, $3)', [randomUUID(), shared, name]);
  }
  const page = await context.newPage();
  await page.setViewportSize({ width: 360, height: 700 });
  return { ...a, context, page, own, shared };
}

/** An add that fails after the page has been left for `to`. */
async function failAdd(page: Page, baseURL: string, name: string, to: string) {
  const held: Route[] = [];
  await page.route("**/*", (route) =>
    route.request().headers()["next-action"] ? void held.push(route) : route.fallback());
  await page.locator("#add-name").fill(name);
  await page.locator("#add-name").press("Enter");
  await expect.poll(() => held.length).toBe(1);
  await go(page, baseURL, to);
  await held[0].abort();
  await expect(notice(page)).toContainText(name);
  await page.unrouteAll({ behavior: "ignoreErrors" });
}

/** Marks the first item while the request cannot go out. */
async function failMark(page: Page) {
  await page.route("**/api/household", (route) => (route.request().method() === "POST" ? route.abort() : route.fallback()));
  await page.locator("button[aria-pressed]").first().click();
  await expect(main(page)).toContainText(en.shopping.notSaved);
  await page.unroute("**/api/household");
}

/** The pages asked for again, not counting those fetched ahead, over `ms`. */
async function loadsWhileIdle(page: Page, ms: number) {
  let count = 0;
  const see = (r: import("@playwright/test").Request) => {
    const headers = r.headers();
    if (r.isNavigationRequest() || (headers.rsc && !headers["next-router-prefetch"] && !headers["next-router-segment-prefetch"])) count += 1;
  };
  page.on("request", see);
  await page.waitForTimeout(ms);
  page.off("request", see);
  return count;
}

test("after B has signed in, Back and Forward show none of A's pages and keep B's unsaved add", async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  const { context, page, own, shared } = await start(browser, baseURL!);
  await page.goto("/", { waitUntil: "networkidle" });
  for (const href of [`/lists/${own}`, "/profile", "/contacts"]) await go(page, baseURL!, href);
  await expect(main(page)).toContainText("Secret Friend");
  await go(page, baseURL!, "/household");
  await expect(main(page)).toContainText("Secret home");

  // In another tab A signs out and B signs in.
  const b = await createSession("Bee");
  const beeList = randomUUID();
  await query('INSERT INTO "GroceryList" (id, "ownerId", name, "updatedAt") VALUES ($1, $2, $3, now())', [beeList, b.userId, "Bee list"]);
  const second = await context.newPage();
  await second.goto("/profile", { waitUntil: "networkidle" });
  await button(second, en.profile.signOut).click();
  await expect(second).toHaveURL(`${baseURL}/sign-in`);
  await signInOnPage(second, b.phone, en.signIn);
  await second.close();

  // The first tab learns of B from a page that it has to ask for.
  await page.bringToFront();
  await go(page, baseURL!, "/inbox");
  await go(page, baseURL!, "/");
  await go(page, baseURL!, `/lists/${beeList}`);
  await failAdd(page, baseURL!, "Bee eggs", "/inbox");

  const shown = async (step: string) => {
    await page.waitForLoadState("networkidle");
    // Waits for the page that the router kept to be replaced.
    for (const secret of secrets) await expect(page.locator("body"), `${step}: ${secret}`).not.toContainText(secret);
    await expect(page, step).not.toHaveTitle(/Secret/);
    expect(await loadsWhileIdle(page, 2_000), `${step}: still loading`).toBe(0);
    if (!page.url().endsWith(`/lists/${beeList}`)) await expect(notice(page), step).toContainText("Bee eggs");
    else await expect(main(page), step).toContainText("Bee eggs");
    expect(await warnsOnLeave(page), step).toBe(true);
  };

  // Each page under Profile was reached through it.
  // A list page has no tabs, so it was left for "/" by its arrow.
  const back = ["/profile", "/", `/lists/${beeList}`, "/", "/inbox", "/profile", "/household", "/profile", "/contacts", "/profile", "/", `/lists/${own}`, "/"];
  for (const path of back) {
    await page.goBack();
    await expect(page).toHaveURL(`${baseURL}${path}`);
    await shown(`back to ${path}`);
    if (path === `/lists/${own}`) {
      await expect(main(page).getByRole("heading", { level: 1 })).toHaveText(en.notFound.title);
      await expect(page).toHaveTitle(`${en.notFound.title} | ${en.appName}`);
    }
    if (path === "/contacts") await expect(main(page).getByRole("heading", { level: 1 })).toHaveText(en.contacts.title);
    if (path === "/" || path === "/household") await expect(page.locator(`a[href="/household/lists/${shared}"]`)).toHaveCount(0);
  }
  for (const path of [`/lists/${own}`, "/", "/profile", "/contacts", "/profile", "/household"]) {
    await page.goForward();
    await expect(page).toHaveURL(`${baseURL}${path}`);
    await shown(`forward to ${path}`);
  }
  await context.close();
});

for (const [where, pathOf] of [
  ["their own list", (ids: { own: string; shared: string }) => `/lists/${ids.own}`],
  ["a household list", (ids: { own: string; shared: string }) => `/household/lists/${ids.shared}`],
] as const) {
  test(`B signing in with the Sign in button on ${where} of A gets "not found", also as the title`, async ({ browser, baseURL }) => {
    const { context, page, userId, own, shared } = await start(browser, baseURL!);
    const path = pathOf({ own, shared });
    await page.goto("/", { waitUntil: "networkidle" });
    await go(page, baseURL!, `/household/lists/${shared}`);
    await failMark(page);
    if (path.startsWith("/lists/")) {
      await go(page, baseURL!, "/");
      await go(page, baseURL!, path);
    }
    await expect(page).toHaveTitle(new RegExp(where === "a household list" ? "^Secret shared" : "^Secret weekly"));
    await query('DELETE FROM "Session" WHERE "userId" = $1', [userId]);
    const retry = path.startsWith("/lists/") ? markNotice(page) : main(page);
    await retry.getByRole("button", { name: t.retry, exact: true }).click();
    await button(page, en.signIn.title).click();
    const b = await createSession("Bee");
    await signInOnPage(page, b.phone, en.signIn);

    await expect(page).toHaveURL(`${baseURL}${path}`);
    await page.waitForLoadState("networkidle");
    await expect(main(page).getByRole("heading", { level: 1 })).toHaveText(en.notFound.title);
    expect(await loadsWhileIdle(page, 2_000)).toBe(0);
    await expect(page).toHaveTitle(`${en.notFound.title} | ${en.appName}`);
    for (const secret of secrets) await expect(page.locator("body")).not.toContainText(secret);
    await expect(markNotice(page)).toHaveCount(0);
    await context.close();
  });
}

for (const who of ["B", "A"] as const) {
  test(`a poll that succeeds after a refusal, as ${who}, ${who === "B" ? "removes A's notices" : "keeps A's unsaved changes"}`, async ({ browser, baseURL }) => {
    const { context, page, userId, own, shared } = await start(browser, baseURL!);
    await page.goto(`/lists/${own}`, { waitUntil: "networkidle" });
    await failAdd(page, baseURL!, "Secret eggs", "/household");
    // Household lists are reached from the Lists page.
    await go(page, baseURL!, "/");
    await go(page, baseURL!, `/household/lists/${shared}`);
    await failMark(page);
    await go(page, baseURL!, "/inbox");
    await expect(markNotice(page)).toContainText("Secret shared");

    const refused = page.waitForResponse((r) => r.url().includes("/api/shopping?") && r.status() === 401);
    await query('DELETE FROM "Session" WHERE "userId" = $1', [userId]);
    await refused;
    // Nothing has changed for the page yet: the changes wait for their owner.
    await expect(notice(page)).toContainText("Secret eggs");

    // Signed in again in another tab, then back to this one.
    let token: string;
    if (who === "B") token = (await createSession("Bee")).token;
    else {
      token = randomBytes(32).toString("base64url");
      await query(`INSERT INTO "Session" ("tokenHash", "userId", "expiresAt") VALUES ($1, $2, now() + interval '1 day')`, [tokenHash(token), userId]);
    }
    await context.addCookies([{ name: "session", value: token, url: baseURL! }]);
    // The poll that now succeeds loads the page again.
    const reloaded = page.waitForResponse((r) => {
      const headers = r.request().headers();
      return new URL(r.url()).pathname === "/inbox" && Boolean(headers.rsc) && !headers["next-router-prefetch"] && !headers["next-router-segment-prefetch"];
    });
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await (await reloaded).finished();
    // As B it loads once more, for the change of user.
    await page.waitForTimeout(1_000);

    if (who === "B") {
      await expect(notice(page)).toHaveCount(0);
      await expect(markNotice(page)).toHaveCount(0);
      for (const secret of secrets) await expect(page.locator("body")).not.toContainText(secret);
      await expect.poll(() => warnsOnLeave(page)).toBe(false);
    }
    expect(await loadsWhileIdle(page, 6_000)).toBe(0);
    if (who === "A") {
      await expect(notice(page)).toContainText("Secret eggs");
      await expect(markNotice(page)).toContainText("Secret shared");
      expect(await warnsOnLeave(page)).toBe(true);
    }
    await context.close();
  });
}

test("a late 401 for an earlier tap does not say that a newer one was signed out", async ({ browser, baseURL }) => {
  const { context, page, shared } = await start(browser, baseURL!);
  await page.goto(`/household/lists/${shared}`, { waitUntil: "networkidle" });
  const posts: Route[] = [];
  // No poll either: an answer to one would take the message away again.
  await page.route(/\/api\/household/, (route) =>
    route.request().method() === "POST" ? void posts.push(route) : route.abort());
  const first = page.locator("button[aria-pressed]").first();
  await first.click();
  await expect.poll(() => posts.length).toBe(1);
  await first.click();
  await expect.poll(() => posts.length).toBe(2);
  const saved = page.waitForResponse((r) => r.url().endsWith("/api/household") && r.request().method() === "POST");
  await posts[1].continue();
  expect((await saved).status()).toBe(200);
  // Another item fails, so that there is something to report.
  await main(page).getByRole("listitem").filter({ hasText: "Secret bread" }).locator("button[aria-pressed]").first().click();
  await expect.poll(() => posts.length).toBe(3);
  await posts[2].abort();
  await expect(main(page)).toContainText(en.shopping.notSaved);

  const late = page.waitForResponse((r) => r.url().endsWith("/api/household") && r.status() === 401);
  await posts[0].fulfill({ status: 401, contentType: "application/json", body: "{}" });
  await late;
  await page.waitForTimeout(500);
  await expect(button(page, en.signIn.title)).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText(en.shopping.signedOut);
  await context.close();
});
