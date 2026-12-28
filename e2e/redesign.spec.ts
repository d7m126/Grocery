import { expect, test, type Browser, type Locator, type Page, type Route } from "@playwright/test";
import { randomUUID } from "node:crypto";

import { ar } from "../src/i18n/messages/ar";
import { en } from "../src/i18n/messages/en";
import {
  createList,
  createSession,
  editName,
  lowContrastTexts,
  query,
  setLocale,
  signIn,
  signInOnPage,
  toTabs,
  type Locale,
} from "./helpers";

// The tabs, the header of each page, New list and the Profile with its sheets.

const messages = { en, ar };

async function open(browser: Browser, baseURL: string, locale: Locale = "en", js = true, name = "Sara") {
  const context = await browser.newContext({ baseURL, javaScriptEnabled: js });
  await setLocale(context, baseURL, locale);
  const user = await signIn(context, baseURL, name);
  const page = await context.newPage();
  await page.setViewportSize({ width: 320, height: 640 });
  return { ...user, context, page };
}

async function makeHousehold(userId: string, name = "Home", others = 0) {
  const id = randomUUID();
  await query('INSERT INTO "Household" (id, name) VALUES ($1, $2)', [id, name]);
  const add = (member: string) =>
    query('INSERT INTO "HouseholdMember" ("userId", "householdId") VALUES ($1, $2)', [member, id]);
  await add(userId);
  for (let i = 0; i < others; i++) await add((await createSession("Member")).userId);
  return id;
}

const main = (page: Page) => page.getByRole("main");
const button = (scope: Page | Locator, name: string) => scope.getByRole("button", { name, exact: true });
const listsOf = (column: "ownerId" | "householdId", id: string) =>
  query<{ id: string; name: string }>(`SELECT id, name FROM "GroceryList" WHERE "${column}" = $1`, [id]);
const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** Chromium reports a dialog's events with the next frame. */
const nextFrames = (page: Page) =>
  page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

/** A household list, a received and a sent one, and a list of the user's own. */
async function everyList(userId: string) {
  const other = await createSession("Omar");
  const household = await makeHousehold(userId);
  const [own, shared, received, sent] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  await query('INSERT INTO "GroceryList" (id, "ownerId", name, "updatedAt") VALUES ($1, $2, $3, now())', [own, userId, "Own"]);
  await query('INSERT INTO "GroceryList" (id, "householdId", name, "updatedAt") VALUES ($1, $2, $3, now())', [shared, household, "Shared"]);
  for (const [id, from, to] of [[received, other.userId, userId], [sent, userId, other.userId]]) {
    await query('INSERT INTO "SentList" (id, "senderId", "recipientId", name, status) VALUES ($1, $2, $3, $4, $5)', [id, from, to, "Passed on", "accepted"]);
  }
  return { own, shared, received, sent };
}

for (const locale of ["en", "ar"] as const) {
  const m = messages[locale];

  test.describe(`redesign in ${locale}`, () => {
    test("each page marks its tab, has one title and the right back arrow", async ({ browser, baseURL }) => {
      const { context, page, userId } = await open(browser, baseURL!, locale);
      const { own, shared, received, sent } = await everyList(userId);
      const [lists, create, profile] = [m.lists.title, m.lists.newList, m.profile.title];
      const cases: [string, string, "page" | "true", string | null][] = [
        ["/", lists, "page", null],
        // An empty list cannot be sent, so its send page has no bar of its own.
        [`/lists/${own}/send`, lists, "true", `/lists/${own}`],
        // Unfinished ones are on the Lists page.
        [`/inbox/list/${received}`, lists, "true", "/"],
        [`/sent/${sent}`, lists, "true", "/"],
        ["/lists/new", create, "page", null],
        ["/profile", profile, "page", null],
        ["/contacts", profile, "true", "/profile"],
        ["/household", profile, "true", "/profile"],
        ["/inbox", profile, "true", "/profile"],
        ["/sent", profile, "true", "/profile"],
      ];
      for (const [path, tab, current, back] of cases) {
        await page.goto(path);
        const marked = page.getByRole("navigation").locator("[aria-current]");
        await expect(marked, path).toHaveCount(1);
        await expect(marked, path).toContainText(tab);
        await expect(marked, path).toHaveAttribute("aria-current", current);
        await expect(page.locator("h1"), path).toHaveCount(1);
        await expect(page.locator("main header h1"), path).toBeVisible();
        const arrow = page.locator("main header").getByRole("link", { name: m.back, exact: true });
        if (back) await expect(arrow, path).toHaveAttribute("href", back);
        else await expect(arrow, path).toHaveCount(0);
        await expect(page.getByRole("banner"), path).toHaveCount(0);
      }
      // The pages of a list have their own bar in place of the tabs.
      for (const [path, back] of [[`/lists/${own}`, "/"], [`/household/lists/${shared}`, "/"]]) {
        await page.goto(path);
        await expect(page.getByRole("navigation"), path).toBeHidden();
        await expect(page.locator("main [data-bottom-bar]"), path).toBeVisible();
        await expect(page.locator("h1"), path).toHaveCount(1);
        await expect(page.locator("main header").getByRole("link", { name: m.back, exact: true }), path).toHaveAttribute("href", back);
        await expect(page.getByRole("banner"), path).toHaveCount(0);
      }
      // Finished and declined ones are in History.
      for (const change of [`"finishedAt" = now()`, `status = 'declined', "finishedAt" = NULL`]) {
        await query(`UPDATE "SentList" SET ${change} WHERE id = ANY($1::uuid[])`, [[received, sent]]);
        for (const [path, back] of [[`/inbox/list/${received}`, "/inbox"], [`/sent/${sent}`, "/sent"]]) {
          await page.goto(path);
          await expect(page.locator("main header").getByRole("link", { name: m.back, exact: true }), path).toHaveAttribute("href", back);
        }
      }
      await context.close();
    });

    test("a list is for the user unless the household is chosen", async ({ browser, baseURL }) => {
      const { context, page, userId } = await open(browser, baseURL!, locale);
      await page.goto("/lists/new");
      // Without a household there is nothing to choose.
      await expect(page.getByRole("radio")).toHaveCount(0);
      await expect(main(page).getByRole("group")).toHaveCount(0);

      const household = await makeHousehold(userId, "Home");
      await page.reload();
      await expect(main(page).getByRole("group", { name: m.lists.forWho })).toBeVisible();
      const forMe = page.getByRole("radio", { name: m.lists.forMe });
      const forAll = page.getByRole("radio", { name: m.lists.forHousehold });
      await expect(forMe).toBeChecked();
      await expect(forAll).not.toBeChecked();
      for (const radio of [forMe, forAll]) {
        const label = main(page).locator("label").filter({ has: radio });
        expect((await label.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
      expect(await lowContrastTexts(page)).toEqual([]);

      const id = await createList(page, locale, "Mine");
      expect(await listsOf("ownerId", userId)).toEqual([{ id, name: "Mine" }]);
      const shared = await createList(page, locale, "Ours", true);
      expect(await listsOf("householdId", household)).toEqual([{ id: shared, name: "Ours" }]);
      // Both are where they are expected.
      await page.goto("/");
      await expect(main(page).locator(`a[href="/lists/${id}"]`)).toBeVisible();
      await expect(main(page).locator(`a[href="/household/lists/${shared}"]`)).toBeVisible();
      await page.goto("/household");
      await expect(main(page)).toContainText(m.household.listsElsewhere);
      await expect(main(page).locator('a[href^="/household/lists/"]')).toHaveCount(0);
      await context.close();
    });

    for (const js of [true, false]) {
      test(`an error keeps the name and the choice, ${js ? "with" : "without"} JavaScript`, async ({ browser, baseURL }) => {
        const { context, page, userId } = await open(browser, baseURL!, locale, js);
        const household = await makeHousehold(userId);
        await page.goto("/lists/new");
        if (js) await page.waitForLoadState("networkidle");
        const name = page.getByLabel(m.lists.newName, { exact: true });
        const forAll = page.getByRole("radio", { name: m.lists.forHousehold });
        await forAll.check();
        // Passes the browser's `required`, and not the server. Twice: the form
        // is reset after every answer.
        for (let i = 0; i < 2; i++) {
          await name.fill("   ");
          await button(page, m.lists.create).click();
          await expect(main(page).getByRole("alert")).toHaveText(m.lists.errors.listNameRequired);
          await expect(name).toHaveValue("   ");
          await expect(forAll).toBeChecked();
        }
        await name.fill("Ours");
        await button(page, m.lists.create).click();
        await expect(page).toHaveURL(/\/household\/lists\/[0-9a-f-]{36}$/);
        expect(await listsOf("householdId", household)).toHaveLength(1);
        expect(await listsOf("ownerId", userId)).toEqual([]);
        await context.close();
      });

      test(`a forged household is refused, ${js ? "with" : "without"} JavaScript`, async ({ browser, baseURL }) => {
        const { context, page, userId } = await open(browser, baseURL!, locale, js);
        await makeHousehold(userId);
        const theirs = await makeHousehold((await createSession("Stranger")).userId, "Theirs");
        await page.goto("/lists/new");
        if (js) await page.waitForLoadState("networkidle");
        await page.getByLabel(m.lists.newName, { exact: true }).fill("Sneaky");
        const forAll = page.getByRole("radio", { name: m.lists.forHousehold });
        await forAll.check();
        // After checking: React puts the value back on a change.
        await forAll.evaluate((input: HTMLInputElement, value) => {
          input.value = value;
        }, theirs);
        await button(page, m.lists.create).click();
        await expect(main(page).getByRole("alert")).toBeVisible();
        await expect(page).toHaveURL(/\/lists\/new$/);
        expect(await listsOf("householdId", theirs)).toEqual([]);
        expect(await listsOf("ownerId", userId)).toEqual([]);
        await context.close();
      });
    }

    test("the same form sent twice makes one list, without JavaScript too", async ({ browser, baseURL }) => {
      const { context, page, userId } = await open(browser, baseURL!, locale, false);
      await page.goto("/lists/new");
      await page.getByLabel(m.lists.newName, { exact: true }).fill("Once");
      const posted = page.waitForRequest((r) => r.method() === "POST");
      await button(page, m.lists.create).click();
      const request = await posted;
      await expect(page).toHaveURL(/\/lists\/[0-9a-f-]{36}$/);
      // As when the browser is told to send the form again.
      const again = await context.request.post(request.url(), {
        headers: await request.allHeaders(),
        data: request.postDataBuffer()!,
        maxRedirects: 0,
      });
      expect(again.status()).toBe(303);
      expect(page.url()).toContain(again.headers().location);
      expect(await listsOf("ownerId", userId)).toHaveLength(1);
      await context.close();
    });

    test("a signed-out visitor of New list signs in and arrives there", async ({ page, context, baseURL }) => {
      await setLocale(context, baseURL!, locale);
      const user = await createSession("Sara");
      await page.goto("/lists/new");
      await expect(page).toHaveURL(`${baseURL}/sign-in?next=%2Flists%2Fnew`);
      await expect(page.getByRole("banner").getByText(m.appName)).toBeVisible();
      await expect(page.getByRole("navigation")).toHaveCount(0);
      await expect(page.locator("h1")).toHaveCount(1);
      await signInOnPage(page, user.phone, m.signIn);
      await expect(page).toHaveURL(`${baseURL}/lists/new`);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(m.lists.newList);
      // Signed in now: the app's header is gone without loading the page anew.
      await expect(page.getByRole("banner")).toHaveCount(0);
      await expect(page.getByRole("navigation")).toBeVisible();
    });

    test("welcome has the app's header, one title and no tabs", async ({ page, context, baseURL }) => {
      await setLocale(context, baseURL!, locale);
      await signIn(context, baseURL!, null);
      await page.goto("/welcome");
      await expect(page.getByRole("banner").getByText(m.appName)).toBeVisible();
      await expect(page.getByRole("banner").getByRole("button")).toHaveCount(1);
      await expect(page.getByRole("navigation")).toHaveCount(0);
      await expect(page.locator("h1")).toHaveCount(1);
    });

    test("the empty Lists page offers to make a list and to add a person", async ({ browser, baseURL }) => {
      const { context, page } = await open(browser, baseURL!, locale);
      await page.goto("/");
      await main(page).getByRole("link", { name: m.contacts.add, exact: true }).click();
      await expect(page).toHaveURL(`${baseURL}/contacts`);
      await page.goto("/");
      await main(page).getByRole("link", { name: m.lists.makeList, exact: true }).click();
      await expect(page).toHaveURL(`${baseURL}/lists/new`);
      await context.close();
    });

    test("the name sheet closes by Escape and Cancel, returns the focus and keeps nothing typed", async ({ browser, baseURL }) => {
      const { context, page, userId } = await open(browser, baseURL!, locale);
      await page.goto("/profile", { waitUntil: "networkidle" });
      const edit = button(page, m.profile.edit);
      const dialog = page.getByRole("dialog", { name: m.profile.editName, exact: true });
      const field = dialog.getByRole("textbox", { name: m.name.label, exact: true });
      const frames = () =>
        page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      const stored = () => query('SELECT name FROM "User" WHERE id = $1', [userId]);
      await expect(dialog).toHaveCount(0);
      for (const close of [() => page.keyboard.press("Escape"), () => button(dialog, m.cancel).click()]) {
        await edit.press("Enter");
        await expect(dialog).toBeVisible();
        expect(await dialog.evaluate((d) => d.matches(":modal"))).toBe(true);
        await expect(field).toHaveValue("Sara");
        await field.fill("Not saved");
        await close();
        await expect(dialog).toHaveCount(0);
        await expect(edit).toBeFocused();
        await frames();
      }
      expect(await stored()).toEqual([{ name: "Sara" }]);
      await expect(main(page).getByText(m.name.saved)).toHaveCount(0);

      await editName(page, locale, "Sarah");
      await expect(dialog).toHaveCount(0);
      await expect(edit).toBeFocused();
      await expect(main(page).getByRole("status")).toHaveText(m.name.saved);
      await expect(main(page).getByText("Sarah", { exact: true })).toBeVisible();
      expect(await stored()).toEqual([{ name: "Sarah" }]);
      await frames();
      // The message goes when the sheet is opened again, and a second save says it again.
      await edit.click();
      await expect(field).toHaveValue("Sarah");
      await expect(main(page).getByText(m.name.saved)).toHaveCount(0);
      await button(dialog, m.name.save).click();
      await expect(dialog).toHaveCount(0);
      await expect(main(page).getByRole("status")).toHaveText(m.name.saved);
      await context.close();
    });

    test("the name sheet cannot be closed while a slow save is on its way", async ({ browser, baseURL }) => {
      const { context, page, userId } = await open(browser, baseURL!, locale);
      await page.goto("/profile", { waitUntil: "networkidle" });
      const held: Route[] = [];
      await page.route("**/*", (route) =>
        route.request().headers()["next-action"] ? void held.push(route) : route.fallback());
      const edit = button(page, m.profile.edit);
      const dialog = page.getByRole("dialog", { name: m.profile.editName, exact: true });
      const field = dialog.getByRole("textbox", { name: m.name.label, exact: true });
      const cancel = button(dialog, m.cancel);
      await edit.click();
      await field.fill("Sarah");
      await button(dialog, m.name.save).click();
      await expect.poll(() => held.length).toBe(1);
      await expect(cancel).toBeDisabled();
      await expect(button(dialog, m.name.save)).toBeDisabled();
      // The sheet is locked one render after its buttons are disabled.
      await nextFrames(page);
      // A browser gives way to a second Escape unless more is done.
      for (let i = 0; i < 3; i++) {
        await page.keyboard.press("Escape");
        await nextFrames(page);
        await expect(dialog).toBeVisible();
        expect(await dialog.evaluate((d) => d.matches(":modal"))).toBe(true);
      }
      await expect(field).toHaveValue("Sarah");

      await held[0].continue();
      await expect(dialog).toHaveCount(0);
      await expect(edit).toBeFocused();
      await expect(main(page).getByRole("status")).toHaveText(m.name.saved);
      expect(await query('SELECT name FROM "User" WHERE id = $1', [userId])).toEqual([{ name: "Sarah" }]);
      // Open again, it closes as usual.
      await nextFrames(page);
      await edit.click();
      await expect(cancel).toBeEnabled();
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await context.close();
    });

    test("an offline save says so in the sheet, keeps the text and can be tried again", async ({ browser, baseURL }) => {
      const { context, page, userId } = await open(browser, baseURL!, locale);
      await page.goto("/profile", { waitUntil: "networkidle" });
      const edit = button(page, m.profile.edit);
      const dialog = page.getByRole("dialog", { name: m.profile.editName, exact: true });
      const field = dialog.getByRole("textbox", { name: m.name.label, exact: true });
      const stored = () => query('SELECT name FROM "User" WHERE id = $1', [userId]);
      await edit.click();
      await field.fill("Sarah");
      await context.setOffline(true);
      await button(dialog, m.name.save).click();
      await expect(dialog.getByRole("alert")).toHaveText(m.name.errors.unavailable);
      await expect(field).toHaveValue("Sarah");
      await expect(field).toBeFocused();
      // The name is not what is wrong.
      await expect(field).not.toHaveAttribute("aria-invalid", "true");
      await expect(page.locator("h1")).toHaveText(m.profile.title);
      await expect(button(dialog, m.cancel)).toBeEnabled();
      expect(await stored()).toEqual([{ name: "Sara" }]);
      // It can be left, and tried again later.
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(edit).toBeFocused();
      await nextFrames(page);
      await edit.click();
      await field.fill("Sarah");
      await button(dialog, m.name.save).click();
      await expect(dialog.getByRole("alert")).toHaveText(m.name.errors.unavailable);
      await context.setOffline(false);
      await button(dialog, m.name.save).click();
      await expect(dialog).toHaveCount(0);
      await expect(main(page).getByRole("status")).toHaveText(m.name.saved);
      expect(await stored()).toEqual([{ name: "Sarah" }]);
      await context.close();
    });

    test("a save from a page older than the app asks to reload", async ({ browser, baseURL }) => {
      const { context, page, userId } = await open(browser, baseURL!, locale);
      await page.goto("/profile", { waitUntil: "networkidle" });
      // As after a deployment: the page calls an action the server no longer has.
      await page.route("**/*", (route) => {
        const headers = route.request().headers();
        if (!headers["next-action"]) return route.fallback();
        return route.fallback({ headers: { ...headers, "next-action": "0".repeat(headers["next-action"].length) } });
      });
      await button(page, m.profile.edit).click();
      const dialog = page.getByRole("dialog", { name: m.profile.editName, exact: true });
      const field = dialog.getByRole("textbox", { name: m.name.label, exact: true });
      await field.fill("Sarah");
      await button(dialog, m.name.save).click();
      await expect(dialog.getByRole("alert")).toHaveText(m.name.errors.reload);
      await expect(field).toHaveValue("Sarah");
      await expect(field).not.toHaveAttribute("aria-invalid", "true");
      expect(await query('SELECT name FROM "User" WHERE id = $1', [userId])).toEqual([{ name: "Sara" }]);
      await context.close();
    });

    test("a stale household choice has to be made again, without JavaScript", async ({ browser, baseURL }) => {
      const { context, page, userId } = await open(browser, baseURL!, locale, false);
      const first = await makeHousehold(userId, "First", 1);
      await page.goto("/lists/new");
      const name = page.getByLabel(m.lists.newName, { exact: true });
      const forMe = page.getByRole("radio", { name: m.lists.forMe });
      const forAll = page.getByRole("radio", { name: m.lists.forHousehold });
      for (const radio of [forMe, forAll]) await expect(radio).toHaveAttribute("required", "");
      await name.fill("Later");
      await forAll.check();
      // Meanwhile the user has moved to another household.
      await query('DELETE FROM "HouseholdMember" WHERE "userId" = $1', [userId]);
      const second = await makeHousehold(userId, "Second");
      await button(page, m.lists.create).click();

      await expect(main(page).getByRole("alert")).toHaveText(m.lists.errors.householdGone);
      await expect(name).toHaveValue("Later");
      await expect(main(page)).toContainText("Second");
      await expect(forMe).not.toBeChecked();
      await expect(forAll).not.toBeChecked();
      // The browser does not send the form until a choice is made.
      await button(page, m.lists.create).click();
      await expect(page).toHaveURL(`${baseURL}/lists/new`);
      expect(await forMe.evaluate((input: HTMLInputElement) => input.validity.valueMissing)).toBe(true);
      for (const id of [first, second]) expect(await listsOf("householdId", id)).toEqual([]);
      expect(await listsOf("ownerId", userId)).toEqual([]);

      await forAll.check();
      await button(page, m.lists.create).click();
      await expect(page).toHaveURL(/\/household\/lists\/[0-9a-f-]{36}$/);
      expect(await listsOf("householdId", second)).toHaveLength(1);
      expect(await listsOf("ownerId", userId)).toEqual([]);
      await context.close();
    });

    for (const js of [true, false]) {
      test(`someone without a name goes to welcome and on to New list, ${js ? "with" : "without"} JavaScript`, async ({ browser, baseURL }) => {
        const context = await browser.newContext({ baseURL, javaScriptEnabled: js });
        await setLocale(context, baseURL!, locale);
        const { userId } = await signIn(context, baseURL!, null);
        const page = await context.newPage();
        await page.goto("/lists/new");
        await expect(page).toHaveURL(`${baseURL}/welcome?next=%2Flists%2Fnew`);
        if (js) await page.waitForLoadState("networkidle");
        await expect(page.getByRole("navigation")).toHaveCount(0);
        await page.getByRole("textbox", { name: m.name.label, exact: true }).fill("Sara");
        await button(page, m.name.continue).click();
        await expect(page).toHaveURL(`${baseURL}/lists/new`);
        await expect(page.getByRole("heading", { level: 1 })).toHaveText(m.lists.newList);
        await expect(page.getByRole("banner")).toHaveCount(0);
        await expect(page.getByRole("navigation")).toBeVisible();
        expect(await query('SELECT name FROM "User" WHERE id = $1', [userId])).toEqual([{ name: "Sara" }]);
        await context.close();
      });
    }

    test("Profile says how many people in words", async ({ browser, baseURL }) => {
      const { context, page, userId } = await open(browser, baseURL!, locale);
      await makeHousehold(userId, "Home", 1);
      for (let i = 0; i < 3; i++) {
        const other = await createSession("Friend");
        await query('INSERT INTO "Contact" ("userAId", "userBId") VALUES ($1, $2)', [userId, other.userId].sort());
      }
      await page.goto("/profile");
      await expect(main(page).locator('a[href="/contacts"]')).toContainText(locale === "en" ? "3 people" : "٣ أشخاص");
      await expect(main(page).locator('a[href="/household"]')).toContainText(locale === "en" ? "Home · 2 people" : "Home · شخصان");
      await context.close();
    });

    // 320px with the text at its usual size and at 200%.
    for (const size of [16, 32]) {
      test(`Profile, New list and the sheets fit 320px at ${size}px text`, async ({ browser, baseURL }) => {
        const long = locale === "en" ? "W".repeat(50) : "م".repeat(50);
        const { context, page, userId } = await open(browser, baseURL!, locale, true, long);
        await makeHousehold(userId, long, 1);
        const cdp = await context.newCDPSession(page);
        await cdp.send("Page.enable");
        await cdp.send("Page.setFontSizes", { fontSizes: { standard: size, fixed: 26 } });

        await page.goto("/lists/new");
        expect(await overflow(page), "/lists/new").toBeLessThanOrEqual(0);
        await page.goto("/profile", { waitUntil: "networkidle" });
        expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe(`${size}px`);
        expect(await overflow(page), "/profile").toBeLessThanOrEqual(0);

        const rows = [
          [button(page, m.profile.edit), m.profile.editName],
          [main(page).getByRole("button", { name: m.install.title }), m.install.title],
        ] as const;
        for (const [opener, title] of rows) {
          await opener.click();
          const dialog = page.getByRole("dialog", { name: title, exact: true });
          await expect(dialog).toBeVisible();
          expect(await overflow(page), title).toBeLessThanOrEqual(0);
          expect(await dialog.evaluate((d) => d.scrollWidth - d.clientWidth), title).toBeLessThanOrEqual(0);
          const box = (await dialog.boundingBox())!;
          expect(box.x, title).toBeGreaterThanOrEqual(0);
          expect(box.x + box.width, title).toBeLessThanOrEqual(320);
          expect(box.y, title).toBeGreaterThanOrEqual(0);
          expect(box.y + box.height, title).toBeLessThanOrEqual(641);
          // Every button of the sheet can be brought into view and is large enough.
          for (const control of await dialog.getByRole("button").all()) {
            await control.scrollIntoViewIfNeeded();
            // Not exactly 1: the sheet's edges are on parts of a pixel.
            await expect(control).toBeInViewport({ ratio: 0.99 });
            expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
          }
          await page.keyboard.press("Escape");
          await expect(dialog).toHaveCount(0);
        }
        await context.close();
      });
    }

    test("the end of each page can be scrolled clear of the bar and its button", async ({ browser, baseURL }) => {
      const { context, page, userId } = await open(browser, baseURL!, locale);
      const { own } = await everyList(userId);
      for (let i = 0; i < 15; i++) {
        await query('INSERT INTO "ListItem" (id, "listId", name) VALUES ($1, $2, $3)', [randomUUID(), own, `Item ${i}`]);
        await query('INSERT INTO "GroceryList" (id, "ownerId", name, "updatedAt") VALUES ($1, $2, $3, now())', [randomUUID(), userId, `List ${i}`]);
      }
      await page.setViewportSize({ width: 320, height: 500 });
      for (const path of ["/", `/lists/${own}`, "/lists/new", "/profile", "/contacts", "/household"]) {
        await page.goto(path);
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        const { end, bar } = await page.evaluate(() => {
          // A list page has its own bar, which takes the place of the tabs.
          const own = document.querySelector("main [data-bottom-bar]");
          const shown = [...document.querySelectorAll("main :is(a, button, input, p, h2, label, summary, li)")]
            .filter((element) => !own?.contains(element))
            .filter((element) => element.checkVisibility() && element.getBoundingClientRect().height > 1);
          return {
            end: Math.max(...shown.map((element) => element.getBoundingClientRect().bottom)),
            // A bar that scrolls with the page, on a very low screen, covers nothing.
            bar: (own ?? document.querySelector("nav a[href='/lists/new'] > span")!).getBoundingClientRect().top,
          };
        });
        expect(end, path).toBeLessThanOrEqual(bar);
      }
      await context.close();
    });

    test("the page's header and the notice of what is not saved do not cover each other", async ({ browser, baseURL }) => {
      const { context, page, userId } = await open(browser, baseURL!, locale);
      const list = randomUUID();
      await query('INSERT INTO "GroceryList" (id, "ownerId", name, "updatedAt") VALUES ($1, $2, $3, now())', [list, userId, "Weekly"]);
      await page.setViewportSize({ width: 320, height: 420 });
      const header = page.locator("main header");
      const atEnd = () => page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));

      await page.goto(`/lists/${list}`, { waitUntil: "networkidle" });
      await page.route("**/*", (route) =>
        route.request().headers()["next-action"] ? void route.abort() : route.fallback());
      await page.locator("#add-name").fill("Eggs");
      await page.locator("#add-name").press("Enter");
      await expect(main(page).getByRole("alert").first()).toBeVisible();
      await toTabs(page);
      await page.getByRole("navigation").locator('a[href="/profile"]').click();
      await expect(page).toHaveURL(`${baseURL}/profile`);
      const notice = page.getByRole("region", { name: m.lists.notSavedTitle, exact: true });
      await expect(notice).toBeVisible();
      await expect(header).toHaveCSS("position", "static");
      // As the page is first shown, neither covers any of the other.
      await page.evaluate(() => window.scrollTo(0, 0));
      const above = (await notice.boundingBox())!;
      const before = (await header.boundingBox())!;
      expect(above.y + above.height).toBeLessThanOrEqual(before.y + 0.5);
      // Scrolled, the notice stays and the header goes with the page: it does
      // not stick on top of the notice.
      await page.evaluate(() => window.scrollTo(0, 40));
      const scrolled = await page.evaluate(() => window.scrollY);
      expect(scrolled).toBeGreaterThan(0);
      expect((await notice.boundingBox())!.y).toBeCloseTo(above.y, 0);
      expect((await header.boundingBox())!.y).toBeCloseTo(before.y - scrolled, 0);

      // Without the notice the header stays at the top.
      await notice.getByRole("button", { name: m.lists.dismiss }).click();
      await expect(notice).toHaveCount(0);
      await expect(header).toHaveCSS("position", "sticky");
      await atEnd();
      expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
      expect((await header.boundingBox())!.y).toBeCloseTo(0, 0);
      await context.close();
    });
  });
}

test("the notice for a signed-out visitor is under the app's header on sign-in", async ({ browser, baseURL }) => {
  const { context, page, userId } = await open(browser, baseURL!);
  const list = randomUUID();
  await query('INSERT INTO "GroceryList" (id, "ownerId", name, "updatedAt") VALUES ($1, $2, $3, now())', [list, userId, "Weekly"]);
  await page.goto(`/lists/${list}`, { waitUntil: "networkidle" });
  await query('DELETE FROM "Session" WHERE "userId" = $1', [userId]);
  await page.locator("#add-name").fill("Eggs");
  await page.locator("#add-name").press("Enter");
  await expect(page).toHaveURL(/\/sign-in/);
  const notice = page.getByRole("status").filter({ hasText: en.signIn.unsaved });
  await expect(notice).toBeVisible();
  const name = page.getByRole("banner").getByText(en.appName);
  await expect(name).toBeVisible();
  await expect(page.getByRole("navigation")).toHaveCount(0);
  await expect(page.locator("h1")).toHaveCount(1);
  const [header, said, title] = [
    (await name.boundingBox())!,
    (await notice.boundingBox())!,
    (await page.locator("h1").boundingBox())!,
  ];
  expect(header.y + header.height).toBeLessThanOrEqual(said.y);
  expect(said.y + said.height).toBeLessThanOrEqual(title.y);
  await context.close();
});

test("a member removed while New list is open gets no list", async ({ browser, baseURL }) => {
  const { context, page, userId } = await open(browser, baseURL!);
  const household = await makeHousehold(userId, "Home", 1);
  await page.goto("/lists/new", { waitUntil: "networkidle" });
  await page.getByLabel(en.lists.newName, { exact: true }).fill("Late");
  await page.getByRole("radio", { name: en.lists.forHousehold }).check();
  await query('DELETE FROM "HouseholdMember" WHERE "userId" = $1', [userId]);
  await button(page, en.lists.create).click();
  await expect(main(page).getByRole("alert")).toBeVisible();
  await expect(main(page).getByRole("alert")).toHaveText(en.lists.errors.householdGone);
  expect(await listsOf("householdId", household)).toEqual([]);
  expect(await listsOf("ownerId", userId)).toEqual([]);
  await context.close();
});
