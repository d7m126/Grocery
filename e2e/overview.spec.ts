// The Lists page and History.
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";

import { ar } from "../src/i18n/messages/ar";
import { en } from "../src/i18n/messages/en";
import { formatCount, formatNumber } from "../src/lists/format";
import { lowContrastTexts, query, setLocale, signIn, type Locale } from "./helpers";

// Long names without spaces are the worst case for a narrow screen.
const data = {
  en: {
    m: en, me: "S".repeat(60), them: "O".repeat(60), home: "H".repeat(60),
    mine: "M".repeat(60), incoming: "I".repeat(60), shopping: "A".repeat(60),
    outgoing: "W".repeat(60), followed: "F".repeat(60), shared: "D".repeat(60),
  },
  ar: {
    m: ar, me: "س".repeat(60), them: "ع".repeat(60), home: "ب".repeat(60),
    mine: "ق".repeat(60), incoming: "و".repeat(60), shopping: "ت".repeat(60),
    outgoing: "ر".repeat(60), followed: "م".repeat(60), shared: "ك".repeat(60),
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

/** A sent list of these marks, one item each. */
async function sentList(from: User, to: User, name: string, status = "waiting", marks: (string | null)[] = [null]) {
  const id = randomUUID();
  await query('INSERT INTO "SentList" (id, "senderId", "recipientId", name, status) VALUES ($1, $2, $3, $4, $5)', [id, from.userId, to.userId, name, status]);
  for (const [position, mark] of marks.entries()) {
    await query('INSERT INTO "SentItem" (id, "sentListId", position, name, mark) VALUES ($1, $2, $3, $4, $5)', [randomUUID(), id, position, "Milk", mark]);
  }
  return id;
}

async function groceryList(column: "ownerId" | "householdId", of: string, name: string, marks: (string | null)[] = [null]) {
  const id = randomUUID();
  await query(`INSERT INTO "GroceryList" (id, "${column}", name, "updatedAt") VALUES ($1, $2, $3, now())`, [id, of, name]);
  for (const mark of marks) {
    await query('INSERT INTO "ListItem" (id, "listId", name, mark, "createdAt") VALUES ($1, $2, $3, $4, clock_timestamp())', [randomUUID(), id, "Milk", mark]);
  }
  return id;
}

async function household(name: string, ...members: User[]) {
  const id = randomUUID();
  await query('INSERT INTO "Household" (id, name) VALUES ($1, $2)', [id, name]);
  for (const user of members) await join(user, id);
  return id;
}
const join = (user: User, id: string) =>
  query('INSERT INTO "HouseholdMember" ("userId", "householdId") VALUES ($1, $2)', [user.userId, id]);

const statusOf = async (id: string) =>
  (await query<{ status: string }>('SELECT status FROM "SentList" WHERE id = $1', [id]))[0]?.status;

const main = (page: Page) => page.getByRole("main");
const button = (scope: Page | Locator, name: string) => scope.getByRole("button", { name, exact: true });
const status = (page: Page) => main(page).getByRole("status");
const alert = (page: Page) => main(page).getByRole("alert");
const headings = (page: Page) => main(page).getByRole("heading", { level: 2 });
const section = (page: Page, title: string) =>
  main(page).locator("section").filter({ has: page.getByRole("heading", { level: 2, name: title, exact: true }) });
const card = (page: Page, name: string) => main(page).getByRole("listitem").filter({ hasText: name });
const answer = (page: Page, label: string, name: string) => button(main(page), `${label}: ${name}`);
const loaded = (page: Page) => page.waitForLoadState("networkidle");
const soon = { timeout: 12_000 };
/** Keeps the Lists page from following what changes. */
const still = (page: Page) => page.route("**/api/shopping?view=lists", (route) => route.abort());

const progress = (locale: Locale, done: number, total: number) =>
  data[locale].m.shopping.progress.replace("#", formatNumber(locale, done)).replace("%", formatNumber(locale, total));

/** No sideways scrolling, readable, and every control big enough and on the screen. */
async function expectFits(page: Page, width = 320) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), page.url()).toBeLessThanOrEqual(0);
  expect(await lowContrastTexts(page), page.url()).toEqual([]);
  for (const control of await page.locator("main :is(button, summary, a)").all()) {
    if (!(await control.isVisible())) continue;
    const box = (await control.boundingBox())!;
    const what = `${page.url()} ${(await control.getAttribute("aria-label")) ?? (await control.innerText())}`;
    expect(box.height, what).toBeGreaterThanOrEqual(44);
    expect(box.width, what).toBeGreaterThanOrEqual(44);
    expect(box.x, what).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, what).toBeLessThanOrEqual(width + 0.5);
  }
}

const largeText = async (page: Page) => {
  const session = await page.context().newCDPSession(page);
  await session.send("Page.enable");
  await session.send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 26 } });
};

for (const locale of ["en", "ar"] as const) {
  const d = data[locale];
  const m = d.m;
  const t = m.sending;

  test.describe(`the Lists page in ${locale}`, () => {
    test("has four sections and History the rest, fitting 320px also with 200% text", async ({ browser, baseURL }) => {
      const me = await openUser(browser, baseURL!, locale, d.me);
      const them = await openUser(browser, baseURL!, locale, d.them);
      const other = await openUser(browser, baseURL!, locale, "Stranger");
      await befriend(me, them);
      const waiting = await sentList(them, me, d.incoming, "waiting", [null, null]);
      const shopping = await sentList(them, me, d.shopping, "accepted", ["bought", null, null]);
      const own = await groceryList("ownerId", me.userId, d.mine);
      const unanswered = await sentList(me, them, d.outgoing);
      const followed = await sentList(me, them, d.followed, "accepted", ["bought", "unavailable", null, null, null]);
      const home = await household(d.home, me, them);
      const shared = await groceryList("householdId", home, d.shared, ["bought", null]);
      const declined = await sentList(them, me, "Declined in", "declined");
      const finished = await sentList(them, me, "Finished in", "accepted", ["bought"]);
      const declinedOut = await sentList(me, them, "Declined out", "declined");
      await query('UPDATE "SentList" SET "finishedAt" = now() WHERE id = $1', [finished]);
      // Nobody else's.
      await sentList(them, other, "Theirs alone");
      await groceryList("ownerId", them.userId, "Private of them");
      await groceryList("householdId", await household("Elsewhere", other), "Another home");

      await me.page.goto("/");
      await expect(headings(me.page)).toHaveText([m.lists.sentToYou, m.lists.mine, m.lists.sentByYou, m.household.title]);
      const received = section(me.page, m.lists.sentToYou);
      await expect(received.getByRole("listitem")).toHaveCount(2);
      // The waiting one first, with its two answers.
      await expect(received.getByRole("listitem").first()).toContainText(d.incoming);
      await expect(received.getByRole("listitem").first()).toContainText(formatCount(locale, 2, m.lists.itemCount));
      await expect(received.getByRole("listitem").first().getByRole("button")).toHaveCount(2);
      await expect(received.getByRole("listitem").nth(1)).toContainText(progress(locale, 1, 3));
      await expect(received.getByRole("listitem").nth(1).getByRole("button")).toHaveCount(0);
      await expect(section(me.page, m.lists.mine).getByRole("listitem")).toHaveCount(1);
      const sent = section(me.page, m.lists.sentByYou);
      await expect(sent.getByRole("listitem")).toHaveCount(2);
      await expect(sent.getByRole("listitem").filter({ hasText: d.outgoing })).toContainText(t.waitingForAnswer);
      await expect(sent.getByRole("listitem").filter({ hasText: d.followed })).toContainText(progress(locale, 2, 5));
      // The bar, only for the accepted one, two fifths full.
      const bar = sent.getByRole("listitem").filter({ hasText: d.followed }).locator('a span[aria-hidden="true"]:has(> span[style])');
      const [track, fill] = await Promise.all([bar.boundingBox(), bar.locator("span").boundingBox()]);
      expect(fill!.width / track!.width).toBeCloseTo(0.4, 1);
      await expect(sent.locator("span[style]")).toHaveCount(1);
      const household_ = section(me.page, m.household.title);
      await expect(household_.getByRole("listitem")).toHaveCount(1);
      await expect(household_).toContainText(`${m.lists.shared} · ${progress(locale, 1, 2)}`);
      for (const [where, href] of [
        [received, `/inbox/list/${waiting}`], [received, `/inbox/list/${shopping}`],
        [section(me.page, m.lists.mine), `/lists/${own}`],
        [sent, `/sent/${unanswered}`], [sent, `/sent/${followed}`],
        [household_, `/household/lists/${shared}`],
      ] as const) {
        await expect(where.locator(`a[href="${href}"]`)).toBeVisible();
      }
      for (const text of ["Declined in", "Finished in", "Declined out", "Theirs alone", "Private of them", "Another home"]) {
        expect(await me.page.content(), text).not.toContain(text);
      }
      for (const label of [t.accept, t.decline]) {
        const box = (await answer(me.page, label, d.incoming).boundingBox())!;
        expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
      }
      await expectFits(me.page);

      // History: finished and declined only, newest first.
      await me.page.goto("/inbox");
      await expect(main(me.page).locator('a[href^="/inbox/list/"]')).toHaveCount(2);
      await expect(main(me.page).getByRole("listitem").filter({ has: me.page.locator('a[href^="/inbox/list/"]') })).toContainText(["Finished in", "Declined in"]);
      await expectFits(me.page);
      await me.page.goto("/sent");
      await expect(main(me.page).locator('a[href^="/sent/"]')).toHaveCount(1);
      await expect(main(me.page).locator(`a[href="/sent/${declinedOut}"]`)).toContainText(t.status.declined);

      await largeText(me.page);
      for (const path of ["/", "/inbox", "/sent", `/inbox/list/${declined}`, `/sent/${followed}`, "/household", `/household/lists/${shared}`]) {
        await me.page.goto(path);
        await expect(me.page.locator("html")).toHaveCSS("font-size", "32px");
        await expectFits(me.page);
        // The long name is all there, over as many lines as it needs.
        if (path === "/") {
          for (const name of [d.incoming, d.shopping, d.mine, d.outgoing, d.followed, d.shared]) {
            const box = (await main(me.page).locator("bdi").getByText(name, { exact: true }).boundingBox())!;
            expect(box.x, name).toBeGreaterThanOrEqual(0);
            expect(box.x + box.width, name).toBeLessThanOrEqual(320.5);
          }
        }
      }
      for (const user of [me, them, other]) await user.context.close();
    });

    for (const js of [true, false]) {
      test(`the tick opens the list and the cross stays, ${js ? "with" : "without"} JavaScript`, async ({ browser, baseURL }) => {
        const me = await openUser(browser, baseURL!, locale, d.me, js);
        const them = await openUser(browser, baseURL!, locale, d.them);
        const first = await sentList(them, me, d.incoming);
        const second = await sentList(them, me, d.shopping);

        await me.page.goto("/");
        await loaded(me.page);
        await answer(me.page, t.decline, d.incoming).click();
        await expect(status(me.page)).toHaveText(t.done.declined);
        if (js) await expect(status(me.page)).toBeFocused();
        await expect(me.page).toHaveURL(`${baseURL}/?note=declined`);
        await expect(card(me.page, d.incoming)).toHaveCount(0);
        await expect(card(me.page, d.shopping)).toHaveCount(1);
        expect(await statusOf(first)).toBe("declined");

        await answer(me.page, t.accept, d.shopping).click();
        await expect(me.page).toHaveURL(`${baseURL}/inbox/list/${second}`);
        await expect(me.page.getByRole("heading", { level: 1 })).toHaveText(d.shopping);
        expect(await statusOf(second)).toBe("accepted");
        for (const user of [me, them]) await user.context.close();
      });

      test(`cancelled and already answered lists are said, ${js ? "with" : "without"} JavaScript`, async ({ browser, baseURL }) => {
        const me = await openUser(browser, baseURL!, locale, d.me, js);
        const them = await openUser(browser, baseURL!, locale, d.them);

        // Cancelled by the sender meanwhile: tick, then cross.
        for (const label of [t.accept, t.decline]) {
          const id = await sentList(them, me, d.incoming);
          await still(me.page);
          await me.page.goto("/");
          await loaded(me.page);
          await query('DELETE FROM "SentList" WHERE id = $1', [id]);
          await answer(me.page, label, d.incoming).click();
          await expect(status(me.page)).toHaveText(t.done.gone);
          await expect(me.page).toHaveURL(`${baseURL}/?note=gone`);
          await expect(headings(me.page)).toHaveText([m.lists.emptyTitle]);
        }

        // Answered on another device meanwhile.
        for (const [label, became] of [[t.decline, "accepted"], [t.accept, "declined"]] as const) {
          const id = await sentList(them, me, d.shopping);
          await me.page.goto("/");
          await loaded(me.page);
          await query('UPDATE "SentList" SET status = $2 WHERE id = $1', [id, became]);
          await answer(me.page, label, d.shopping).click();
          await expect(alert(me.page)).toHaveText(t.errors.answered);
          if (js) await expect(alert(me.page)).toBeFocused();
          await expect(me.page).not.toHaveURL(/inbox/);
          expect(await statusOf(id)).toBe(became);
          await expectFits(me.page);
          await query('DELETE FROM "SentList" WHERE id = $1', [id]);
        }
        for (const user of [me, them]) await user.context.close();
      });
    }

    test("offline, the tick and the cross show an error where they are", async ({ browser, baseURL }) => {
      const me = await openUser(browser, baseURL!, locale, d.me);
      const them = await openUser(browser, baseURL!, locale, d.them);
      const id = await sentList(them, me, d.incoming);
      await me.page.goto("/");
      await loaded(me.page);
      await me.context.setOffline(true);
      for (const label of [t.accept, t.decline]) {
        await answer(me.page, label, d.incoming).click();
        await expect(alert(me.page)).toHaveText(t.errors.unavailable);
        await expect(alert(me.page)).toBeFocused();
        await expect(me.page).toHaveURL(`${baseURL}/`);
        await expect(answer(me.page, label, d.incoming)).toBeEnabled();
      }
      expect(await statusOf(id)).toBe("waiting");
      await expectFits(me.page);
      await me.context.setOffline(false);
      await answer(me.page, t.accept, d.incoming).click();
      await expect(me.page).toHaveURL(`${baseURL}/inbox/list/${id}`);
      for (const user of [me, them]) await user.context.close();
    });

    test("an open page follows every section", async ({ browser, baseURL }) => {
      test.setTimeout(120_000);
      const me = await openUser(browser, baseURL!, locale, d.me);
      const them = await openUser(browser, baseURL!, locale, d.them);
      await me.page.goto("/");
      await expect(headings(me.page)).toHaveText([m.lists.emptyTitle]);
      await me.page.evaluate(() => Object.assign(window, { kept: true }));

      const incoming = await sentList(them, me, d.incoming);
      await expect(card(me.page, d.incoming)).toHaveCount(1, soon);
      await query('DELETE FROM "SentList" WHERE id = $1', [incoming]);
      await expect(headings(me.page)).toHaveText([m.lists.emptyTitle], soon);

      const out = await sentList(me, them, d.outgoing, "waiting", [null, null]);
      await expect(card(me.page, d.outgoing)).toContainText(t.waitingForAnswer, soon);
      await query(`UPDATE "SentList" SET status = 'accepted' WHERE id = $1`, [out]);
      await expect(card(me.page, d.outgoing)).toContainText(progress(locale, 0, 2), soon);
      await query(`UPDATE "SentItem" SET mark = 'bought' WHERE "sentListId" = $1 AND position = 0`, [out]);
      await expect(card(me.page, d.outgoing)).toContainText(progress(locale, 1, 2), soon);
      await query('UPDATE "SentList" SET "finishedAt" = now() WHERE id = $1', [out]);
      await expect(card(me.page, d.outgoing)).toHaveCount(0, soon);

      const home = await household(d.home, them);
      const shared = await groceryList("householdId", home, d.shared, [null, null]);
      await join(me, home);
      await expect(card(me.page, d.shared)).toContainText(progress(locale, 0, 2), soon);
      await query(`UPDATE "ListItem" SET mark = 'bought' WHERE "listId" = $1`, [shared]);
      await expect(card(me.page, d.shared)).toContainText(progress(locale, 2, 2), soon);
      await groceryList("householdId", home, d.followed);
      await expect(card(me.page, d.followed)).toHaveCount(1, soon);
      await query('DELETE FROM "HouseholdMember" WHERE "userId" = $1', [me.userId]);
      await expect(headings(me.page)).toHaveText([m.lists.emptyTitle], soon);

      await groceryList("ownerId", me.userId, d.mine);
      await expect(card(me.page, d.mine)).toHaveCount(1, soon);
      expect(await me.page.evaluate(() => "kept" in window)).toBe(true);
      for (const user of [me, them]) await user.context.close();
    });

    test("a declined list stays in History, read-only, until removed", async ({ browser, baseURL }) => {
      const me = await openUser(browser, baseURL!, locale, d.me);
      const them = await openUser(browser, baseURL!, locale, d.them);
      const id = await sentList(them, me, d.incoming, "declined", [null, null]);

      await me.page.goto("/inbox");
      await main(me.page).locator(`a[href="/inbox/list/${id}"]`).click();
      await expect(me.page.getByRole("heading", { level: 1 })).toHaveText(d.incoming);
      await expect(main(me.page)).toContainText(t.status.declined);
      await expect(main(me.page).getByRole("link", { name: m.back, exact: true })).toHaveAttribute("href", "/inbox");
      for (const name of [t.accept, t.decline, m.shopping.finish, m.shopping.reopen]) {
        await expect(button(main(me.page), name)).toHaveCount(0);
      }
      await expect(main(me.page).getByRole("listitem")).toHaveCount(2);
      await expect(main(me.page).getByRole("listitem").getByRole("button")).toHaveCount(0);
      await expectFits(me.page);
      await main(me.page).locator("summary").getByText(t.remove, { exact: true }).click();
      await button(main(me.page), t.removeConfirm).click();
      await expect(me.page).toHaveURL(`${baseURL}/inbox?note=removed`);
      await expect(status(me.page)).toHaveText(t.done.removed);
      await expect(main(me.page).getByText(m.inbox.emptyTitle)).toBeVisible();
      // The sender still has it.
      expect(await statusOf(id)).toBe("declined");
      for (const user of [me, them]) await user.context.close();
    });

    for (const js of [true, false]) {
      test(`removing goes back to where the list was, on both sides, ${js ? "with" : "without"} JavaScript`, async ({ browser, baseURL }) => {
        const me = await openUser(browser, baseURL!, locale, d.me, js);
        const them = await openUser(browser, baseURL!, locale, d.them, js);
        const under = await sentList(them, me, d.shopping, "accepted");
        const done = await sentList(them, me, d.incoming, "accepted", ["bought"]);
        await query('UPDATE "SentList" SET "finishedAt" = now() WHERE id = $1', [done]);

        for (const [user, side, id, to, question] of [
          [me, "inbox/list", under, "/", t.removeReceivedQuestion],
          [them, "sent", under, "/", t.removeSentQuestion],
          [me, "inbox/list", done, "/inbox", t.removeReceivedQuestion],
          [them, "sent", done, "/sent", t.removeSentQuestion],
        ] as const) {
          await user.page.goto(`/${side}/${id}`);
          await loaded(user.page);
          await main(user.page).locator("summary").getByText(t.remove, { exact: true }).click();
          await expect(main(user.page).getByText(question, { exact: true })).toBeVisible();
          await button(main(user.page), t.removeConfirm).click();
          await expect(user.page).toHaveURL(`${baseURL}${to}?note=removed`);
          await expect(status(user.page)).toHaveText(t.done.removed);
          await expect(main(user.page).locator(`a[href="/${side}/${id}"]`)).toHaveCount(0);
        }
        expect(await statusOf(under)).toBeUndefined();
        expect(await statusOf(done)).toBeUndefined();
        for (const user of [me, them]) await user.context.close();
      });
    }

    test("the household page only points here, and its lists lead back here", async ({ browser, baseURL }) => {
      const me = await openUser(browser, baseURL!, locale, d.me);
      const id = await groceryList("householdId", await household(d.home, me), d.shared);

      await me.page.goto("/household");
      await expect(main(me.page)).toContainText(m.household.listsElsewhere);
      await expect(main(me.page)).not.toContainText(d.shared);
      await expect(main(me.page).locator('a[href^="/household/lists/"]')).toHaveCount(0);

      await me.page.goto(`/household/lists/${id}`);
      await loaded(me.page);
      await expect(main(me.page).getByRole("link", { name: m.back, exact: true })).toHaveAttribute("href", "/");
      await main(me.page).locator("summary").getByText(m.lists.delete, { exact: true }).click();
      await button(main(me.page), m.lists.deleteConfirm).click();
      await expect(me.page).toHaveURL(`${baseURL}/`);
      await expect(headings(me.page)).toHaveText([m.lists.emptyTitle]);
      await me.context.close();
    });
  });
}
