import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";

import { ar } from "../src/i18n/messages/ar";
import { en } from "../src/i18n/messages/en";
import { formatCount } from "../src/lists/format";
import { createSession, openFromProfile, query, setLocale, signIn, tokenHash, type Locale } from "./helpers";

// The counts on the tabs, and the address that pages ask for them.

const m = { en, ar };
/** The counts, by the key of their words in the messages. */
type Count = "inbox" | "household" | "profile";
/** The two tabs with a badge, by their address, and what each counts. */
type Tab = "/" | "/profile";
const counted = { "/": ["inbox"], "/profile": ["profile", "household"] } as const;

const nav = (page: Page) => page.getByRole("navigation");
/** A tab by the address it leads to, whatever it is called. */
const tab = (page: Page, href: Tab | "/lists/new") => nav(page).locator(`a[href="${href}"]`);
const badge = (page: Page, of: Tab) => tab(page, of).locator("[aria-hidden=true] bdi");
const title = (locale: Locale, of: Tab) => m[locale][of === "/" ? "lists" : "profile"].title;
const named = (locale: Locale, of: Tab, counts: Partial<Record<Count, number>>) =>
  [
    title(locale, of),
    ...counted[of].flatMap((key: Count) =>
      counts[key] ? [formatCount(locale, counts[key], m[locale].badges[key])] : [],
    ),
  ].join(locale === "ar" ? "، " : ", ");
/** A row of the Profile page. */
const row = (page: Page, href: "/contacts" | "/household") => page.locator(`main a[href="${href}"]`);
const rowBadge = (page: Page, href: "/contacts" | "/household") => row(page, href).locator("[aria-hidden=true] bdi");

async function expectNoCount(page: Page, locale: Locale, of: Tab) {
  await expect(tab(page, of)).toHaveAccessibleName(title(locale, of));
  await expect(badge(page, of)).toHaveCount(0);
}

async function sentTo(recipientId: string, status = "waiting") {
  const sender = await createSession("Sender");
  const id = randomUUID();
  await query('INSERT INTO "SentList" (id, "senderId", "recipientId", name, status) VALUES ($1, $2, $3, $4, $5)',
    [id, sender.userId, recipientId, "Weekly", status]);
  await query('INSERT INTO "SentItem" (id, "sentListId", position, name) VALUES ($1, $2, 0, $3)', [randomUUID(), id, "Milk"]);
  return id;
}

async function invite(recipientId: string) {
  const owner = await createSession("Owner");
  const household = randomUUID();
  await query('INSERT INTO "Household" (id, name) VALUES ($1, $2)', [household, "Home"]);
  await query('INSERT INTO "HouseholdMember" ("userId", "householdId") VALUES ($1, $2)', [owner.userId, household]);
  await query('INSERT INTO "Contact" ("userAId", "userBId") VALUES ($1, $2)', [owner.userId, recipientId].sort());
  await query('INSERT INTO "HouseholdInvite" (id, "householdId", "senderId", "recipientId") VALUES ($1, $2, $3, $4)',
    [randomUUID(), household, owner.userId, recipientId]);
}

async function request(phone: string, hidden = false) {
  const sender = await createSession("Asker");
  await query('INSERT INTO "ContactRequest" (id, "senderId", phone, "hiddenAt") VALUES ($1, $2, $3, $4)',
    [randomUUID(), sender.userId, phone, hidden ? new Date() : null]);
}

async function start(context: BrowserContext, baseURL: string, locale: Locale = "en") {
  await setLocale(context, baseURL, locale);
  return signIn(context, baseURL);
}

/** Requests of the page to the address that only counts. */
function counting(page: Page) {
  const seen: string[] = [];
  page.on("request", (r) => void (new URL(r.url()).pathname === "/api/badges" && seen.push(r.url())));
  return seen;
}

const visibility = (page: Page, state: "hidden" | "visible") =>
  page.evaluate((state) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);

for (const locale of ["en", "ar"] as const) {
  test(`tabs count what waits for an answer, in ${locale}`, async ({ page, context, baseURL }) => {
    const user = await start(context, baseURL!, locale);
    const someoneElse = await createSession("Other");
    // Waiting, and what must not count: answered, and another user's.
    await sentTo(user.userId);
    await sentTo(user.userId);
    await sentTo(user.userId, "accepted");
    await sentTo(user.userId, "declined");
    await sentTo(someoneElse.userId);
    await invite(user.userId);
    await invite(someoneElse.userId);
    for (let i = 0; i < 12; i++) await request(user.phone);
    await request(user.phone, true);
    await request(someoneElse.phone);

    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto("/");

    await expect(tab(page, "/")).toHaveAccessibleName(named(locale, "/", { inbox: 2 }));
    await expect(tab(page, "/profile")).toHaveAccessibleName(named(locale, "/profile", { profile: 12, household: 1 }));
    // The words themselves, so that a wrong plural form in the messages shows.
    const names = {
      en: ["Lists, 2 lists waiting for your answer", "Profile, 12 contact requests waiting for your answer, 1 invitation waiting for your answer"],
      ar: ["القوائم، قائمتان تنتظران ردك", "حسابي، ١٢ طلب إضافة ينتظر ردك، دعوة واحدة تنتظر ردك"],
    }[locale];
    for (const name of names) await expect(nav(page).getByRole("link", { name, exact: true })).toBeVisible();
    await expect(badge(page, "/")).toHaveText(locale === "ar" ? "٢" : "2");
    // Both kinds together on the tab.
    await expect(badge(page, "/profile")).toHaveText(locale === "ar" ? "٩+" : "9+");
    await expect(tab(page, "/lists/new")).toHaveAccessibleName(m[locale].lists.newList);
    await expect(tab(page, "/lists/new").locator("bdi")).toHaveCount(0);
    for (const link of await nav(page).getByRole("link").all()) {
      await expect(link).toBeInViewport({ ratio: 1 });
      expect(await link.evaluate((a) => a.scrollWidth - a.clientWidth)).toBeLessThanOrEqual(0);
    }

    // Each row of Profile has its own count, not the sum.
    await page.goto("/profile");
    // A row has room for the whole number; only the tabs stop at 9+.
    await expect(rowBadge(page, "/contacts")).toHaveText(locale === "ar" ? "١٢" : "12");
    await expect(rowBadge(page, "/household")).toHaveText(locale === "ar" ? "١" : "1");
    await expect(row(page, "/contacts")).toContainText(formatCount(locale, 12, m[locale].profile.newRequests));
    await expect(row(page, "/household")).toHaveAccessibleName(
      new RegExp(formatCount(locale, 1, m[locale].badges.household)),
    );
  });
}

test("the rows of Profile count what waits, and follow it without a reload", async ({ page, context, baseURL }) => {
  const user = await start(context, baseURL!);
  await page.clock.install();
  const asked = counting(page);
  await page.goto("/profile", { waitUntil: "networkidle" });
  await expect(rowBadge(page, "/contacts")).toHaveCount(0);
  await expect(rowBadge(page, "/household")).toHaveCount(0);
  await expect(row(page, "/contacts")).not.toContainText("new request");
  await page.evaluate(() => Object.assign(window, { kept: true }));

  await request(user.phone);
  await invite(user.userId);
  await page.clock.runFor(21_000);
  await expect(rowBadge(page, "/contacts")).toHaveText("1");
  await expect(row(page, "/contacts")).toContainText("1 new request");
  await expect(rowBadge(page, "/household")).toHaveText("1");
  await expect(row(page, "/household")).toHaveAccessibleName(/1 invitation waiting for your answer/);
  await expect(tab(page, "/profile")).toHaveAccessibleName(named("en", "/profile", { profile: 1, household: 1 }));
  await expect(badge(page, "/profile")).toHaveText("2");

  await query('UPDATE "ContactRequest" SET "hiddenAt" = now() WHERE phone = $1', [user.phone]);
  await query('DELETE FROM "HouseholdInvite" WHERE "recipientId" = $1', [user.userId]);
  await page.clock.runFor(21_000);
  await expect(rowBadge(page, "/contacts")).toHaveCount(0);
  await expect(rowBadge(page, "/household")).toHaveCount(0);
  await expectNoCount(page, "en", "/profile");
  expect(await page.evaluate(() => "kept" in window)).toBe(true);
  expect(asked).toHaveLength(2);
});

test("exactly nine is shown as 9, ten as 9+", async ({ page, context, baseURL }) => {
  const user = await start(context, baseURL!);
  for (let i = 0; i < 9; i++) await request(user.phone);
  await page.goto("/");
  await expect(badge(page, "/profile")).toHaveText("9");
  await request(user.phone);
  await page.reload();
  await expect(badge(page, "/profile")).toHaveText("9+");
  await expect(tab(page, "/profile")).toHaveAccessibleName(named("en", "/profile", { profile: 10 }));
});

test("counts update without a reload and leave focus and typing alone", async ({ page, context, baseURL }) => {
  const user = await start(context, baseURL!);
  await page.clock.install();
  const asked = counting(page);
  await page.goto("/lists/new", { waitUntil: "networkidle" });
  await expectNoCount(page, "en", "/");
  expect(asked).toHaveLength(0);
  await page.evaluate(() => Object.assign(window, { kept: true }));
  const input = page.getByLabel(en.lists.newName, { exact: true });
  await input.fill("Half typed");
  await input.evaluate((node: HTMLInputElement) => node.setSelectionRange(2, 2));

  await sentTo(user.userId);
  await page.clock.runFor(21_000);
  await expect(tab(page, "/")).toHaveAccessibleName(named("en", "/", { inbox: 1 }));

  await expect(input).toBeFocused();
  await expect(input).toHaveValue("Half typed");
  expect(await input.evaluate((node: HTMLInputElement) => node.selectionStart)).toBe(2);
  expect(await page.evaluate(() => "kept" in window)).toBe(true);
  expect(asked).toHaveLength(1);

  // And down again, when it is answered on another device.
  await query(`UPDATE "SentList" SET status = 'accepted' WHERE "recipientId" = $1`, [user.userId]);
  await page.clock.runFor(21_000);
  await expectNoCount(page, "en", "/");
});

test("a hidden page does not ask, and asks again when it is back", async ({ page, context, baseURL }) => {
  const user = await start(context, baseURL!);
  await page.clock.install();
  const asked = counting(page);
  // A page with no requests of its own: the Lists page brings the counts itself.
  await page.goto("/lists/new", { waitUntil: "networkidle" });
  await visibility(page, "hidden");
  await request(user.phone);
  await page.clock.runFor(90_000);
  expect(asked).toHaveLength(0);
  await expectNoCount(page, "en", "/profile");

  await visibility(page, "visible");
  await expect(tab(page, "/profile")).toHaveAccessibleName(named("en", "/profile", { profile: 1 }));
  expect(asked).toHaveLength(1);
});

test("asking stops once it is refused, and the counts go", async ({ page, context, baseURL }) => {
  const user = await start(context, baseURL!);
  await request(user.phone);
  await page.clock.install();
  const asked = counting(page);
  await page.goto("/lists/new", { waitUntil: "networkidle" });
  await expect(badge(page, "/profile")).toHaveText("1");

  await query('DELETE FROM "Session" WHERE "userId" = $1', [user.userId]);
  const refused = page.waitForResponse((r) => r.url().endsWith("/api/badges"));
  await page.clock.runFor(21_000);
  expect((await refused).status()).toBe(401);
  await expect(badge(page, "/profile")).toHaveCount(0);
  for (let i = 0; i < 3; i++) await page.clock.runFor(30_000);
  expect(asked).toHaveLength(1);
  // The page stays: nothing was asked of the user.
  await expect(page).toHaveURL(`${baseURL}/lists/new`);
});

test("nothing is asked or shown signed out, on sign-in or on welcome", async ({ page, context, baseURL }) => {
  await setLocale(context, baseURL!, "en");
  await page.clock.install();
  const asked = counting(page);
  const quiet = async () => {
    await page.clock.runFor(30_000);
    await page.clock.runFor(30_000);
    expect(asked, page.url()).toHaveLength(0);
    await expect(page.locator("nav bdi")).toHaveCount(0);
  };

  await page.goto("/sign-in", { waitUntil: "networkidle" });
  await quiet();

  const user = await createSession(null);
  await request(user.phone);
  await context.addCookies([{ name: "session", value: user.token, url: baseURL! }]);
  await page.goto("/", { waitUntil: "networkidle" });
  await expect(page).toHaveURL(`${baseURL}/welcome`);
  await quiet();
});

test("a page that already asks for changes brings the counts with that", async ({ page, context, baseURL }) => {
  const user = await start(context, baseURL!);
  await page.clock.install();
  const asked = counting(page);
  const polls: boolean[] = [];
  page.on("request", (r) => void (r.url().includes("/api/shopping?") && polls.push("x-waiting" in r.headers())));
  const poll = () => page.waitForResponse((r) => r.url().includes("/api/shopping?"));
  const first = poll();
  await page.goto("/inbox");
  await first;
  await request(user.phone);

  // The clock is held. It is moved in small steps until the next poll is sent
  // and stands while that is answered, so a slow answer takes no time on it.
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 500);
  for (let i = 0; i < 9; i++) {
    let sent = false;
    const next = page.waitForRequest((r) => r.url().includes("/api/shopping?")).then((r) => {
      sent = true;
      return r;
    });
    while (!sent) {
      await page.clock.runFor(250);
      await page.waitForTimeout(20);
    }
    await (await (await next).response())!.finished();
  }
  await expect(tab(page, "/profile")).toHaveAccessibleName(named("en", "/profile", { profile: 1 }));
  expect(asked).toEqual([]);
  // Only when due, about every third time, not on each.
  expect(polls[0]).toBe(false);
  const withCounts = polls.filter(Boolean).length;
  expect(withCounts).toBeGreaterThanOrEqual(1);
  expect(withCounts).toBeLessThanOrEqual(Math.ceil(polls.length / 2));
});

test("counts drop as soon as each is answered", async ({ page, context, baseURL }) => {
  const user = await start(context, baseURL!);
  const list = await sentTo(user.userId);
  await invite(user.userId);
  await request(user.phone);
  await request(user.phone);
  const asked = counting(page);

  await page.goto(`/inbox/list/${list}`, { waitUntil: "networkidle" });
  await expect(badge(page, "/")).toHaveText("1");
  // Looking is not answering.
  await expect(badge(page, "/")).toHaveText("1");
  await page.getByRole("button", { name: en.sending.accept, exact: true }).click();
  await expectNoCount(page, "en", "/");

  await expect(badge(page, "/profile")).toHaveText("3");
  await openFromProfile(page, "/household");
  await page.getByRole("button", { name: en.household.decline, exact: true }).click();
  await expect(badge(page, "/profile")).toHaveText("2");

  await page.goto("/contacts", { waitUntil: "networkidle" });
  await expect(badge(page, "/profile")).toHaveText("2");
  await page.getByRole("button", { name: en.contacts.accept }).first().click();
  await expect(badge(page, "/profile")).toHaveText("1");
  await page.getByRole("button", { name: en.contacts.decline }).first().click();
  await expectNoCount(page, "en", "/profile");
  expect(asked).toEqual([]);
});

test("contacts leads back to profile", async ({ page, context, baseURL }) => {
  await start(context, baseURL!);
  await page.goto("/contacts");
  await page.getByRole("main").getByRole("link", { name: en.back, exact: true }).click();
  await expect(page).toHaveURL(`${baseURL}/profile`);
});

test("the counts address answers only the signed-in user, uncached", async ({ playwright, baseURL }) => {
  const user = await createSession();
  await request(user.phone);
  const nameless = await createSession(null);
  const api = await playwright.request.newContext({ baseURL });
  const as = (token?: string) => ({ headers: token ? { cookie: `session=${token}` } : undefined });

  for (const token of [undefined, "nonsense", nameless.token]) {
    const response = await api.get("/api/badges", as(token));
    expect(response.status()).toBe(401);
    expect(await response.json()).toEqual({});
    expect(response.headers()["cache-control"]).toBe("no-store");
  }
  const response = await api.get("/api/badges", as(user.token));
  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toBe("no-store");
  expect(await response.json()).toEqual({ inbox: 0, household: 0, profile: 1 });

  expect((await api.post("/api/badges", as(user.token))).status()).toBe(405);
  expect((await api.get("/api/sign-out", as(user.token))).status()).toBe(405);
  expect(await query('SELECT 1 FROM "Session" WHERE "userId" = $1', [user.userId])).toHaveLength(1);
  await api.dispose();
});

test("the sign-out address ends the session, and only for JSON", async ({ playwright, baseURL }) => {
  const user = await createSession();
  const api = await playwright.request.newContext({ baseURL });
  const sessions = () => query('SELECT 1 FROM "Session" WHERE "userId" = $1', [user.userId]);
  const post = (type: string, data = "{}") =>
    api.post("/api/sign-out", { headers: { cookie: `session=${user.token}`, "content-type": type }, data });

  for (const type of ["text/plain", "application/x-www-form-urlencoded", "multipart/form-data; boundary=x", "application/json; charset=utf-8"]) {
    const response = await post(type);
    expect(response.status(), type).toBe(415);
    expect(response.headers()["cache-control"]).toBe("no-store");
    expect(response.headers()["set-cookie"]).toBeUndefined();
  }
  expect(await sessions()).toHaveLength(1);

  const response = await post("application/json");
  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toBe("no-store");
  expect(response.headers()["set-cookie"]).toMatch(/^session=;.*Expires=Thu, 01 Jan 1970/i);
  expect(await sessions()).toEqual([]);
  // The old token is worth nothing now.
  expect((await api.get("/api/badges", { headers: { cookie: `session=${user.token}` } })).status()).toBe(401);
  // Signed out already is not an error.
  expect((await api.post("/api/sign-out", { headers: { "content-type": "application/json" }, data: "{}" })).status()).toBe(200);
  await api.dispose();
});

test("a page of another origin cannot sign the user out", async ({ page, context, baseURL }) => {
  const { createServer } = await import("node:http");
  const server = createServer((_request, response) => response.end("<!doctype html><title>x</title>"));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as { port: number };
  try {
    // Same site, another origin: the worst case, as the cookie goes along.
    for (const host of ["localhost", "127.0.0.1"]) {
      const token = randomBytes(32).toString("base64url");
      const user = await createSession();
      await query(`INSERT INTO "Session" ("tokenHash", "userId", "expiresAt") VALUES ($1, $2, now() + interval '1 day')`,
        [tokenHash(token), user.userId]);
      await context.addCookies([{ name: "session", value: token, url: baseURL! }]);

      await page.goto(`http://${host}:${port}/`);
      const tried = await page.evaluate(async (url) => {
        try {
          await fetch(url, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: "{}" });
          return "sent";
        } catch {
          return "blocked";
        }
      }, `${baseURL}/api/sign-out`);
      expect(tried).toBe("blocked");
      await page.evaluate((url) => fetch(url, { method: "POST", mode: "no-cors", credentials: "include", body: "{}" }).then(() => {}), `${baseURL}/api/sign-out`);

      const posted = page.waitForResponse((r) => r.url() === `${baseURL}/api/sign-out` && r.request().method() === "POST");
      await page.evaluate((url) => {
        const form = document.body.appendChild(document.createElement("form"));
        Object.assign(form, { method: "post", action: url, enctype: "text/plain" });
        form.submit();
      }, `${baseURL}/api/sign-out`);
      expect((await posted).status()).toBe(415);
      expect(await query('SELECT 1 FROM "Session" WHERE "userId" = $1 AND "tokenHash" = $2', [user.userId, tokenHash(token)])).toHaveLength(1);
    }
  } finally {
    server.close();
  }
});
