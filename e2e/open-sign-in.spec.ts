import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";

import { openDatabaseUrl, run } from "../tests/open-database";
import { ar } from "../src/i18n/messages/ar";
import { en } from "../src/i18n/messages/en";
import { firebaseURL } from "./firebase/settings";
import { lowContrastTexts, query, randomPhone, setLocale } from "./helpers";
import { openURL } from "./open/settings";

// Sign-in with SIGN_IN_MODE=open, on the third server and its own database.

test.use({ baseURL: openURL });

const messages = { en, ar };
const arabic = (digits: string) => digits.replace(/\d/g, (d) => "٠١٢٣٤٥٦٧٨٩"[Number(d)]);
const local = (phone: string) => `0${phone.slice(4)}`;
const db = (sql: string, values: unknown[] = []) => run(openDatabaseUrl("open_e2e"), sql, values);
const usersOf = (phone: string) => db('SELECT id, name FROM "User" WHERE phone = $1', [phone]);

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const alert = (page: Page) => page.getByRole("main").getByRole("alert");
const phoneField = (page: Page) => page.locator("#phone");
const sessionCookie = async (context: BrowserContext) =>
  (await context.cookies()).find(({ name }) => name === "session");

async function send(page: Page, phone: string, t = en) {
  await phoneField(page).fill(phone);
  await button(page, t.signIn.title).click();
}

async function expectFits(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  for (const control of await page.getByRole("main").locator("button, select, input:not([type=hidden])").all()) {
    expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
}

for (const locale of ["en", "ar"] as const) {
  const t = messages[locale];

  for (const js of [true, false]) {
    test.describe(`open sign-in in ${locale}, ${js ? "with" : "without"} JavaScript`, () => {
      test.use({ javaScriptEnabled: js });
      test.beforeEach(async ({ context }) => {
        await setLocale(context, openURL, locale);
      });

      test("shows the notice, keeps the input on errors and signs in", async ({ page, context }) => {
        await page.goto("/sign-in?next=%2Fprofile");
        await page.waitForLoadState("networkidle");
        const main = page.getByRole("main");
        await expect(main.getByText(t.signIn.openNotice)).toBeVisible();
        await expect(page.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
        await expect(page.locator("#country option")).toHaveCount(1);
        await expect(page.locator("#country")).toHaveValue("SA");
        await expect(main.locator("#code")).toHaveCount(0);
        await expect(main.getByRole("button")).toHaveCount(1);
        // Apart from the notice and the label of the country, nothing speaks of a code or an SMS.
        const rest = (await main.innerText())
          .replace(t.signIn.openNotice, "")
          .replace(t.signIn.country, "");
        expect(rest).not.toMatch(/\bcode\b|SMS|رمز|رسالة/i);
        expect(await lowContrastTexts(page)).toEqual([]);
        await expectFits(page);

        for (const [bad, error] of [
          ["123", t.signIn.errors.invalidPhone],
          ["+971501234567", t.signIn.errors.numberNotAllowed],
        ]) {
          await send(page, bad, t);
          await expect(alert(page)).toHaveText(error);
          await expect(phoneField(page)).toHaveValue(bad);
          await expect(main.getByText(t.signIn.openNotice)).toBeVisible();
          if (js) await expect(phoneField(page)).toBeFocused();
        }
        expect(await sessionCookie(context)).toBeUndefined();

        const phone = randomPhone();
        await send(page, arabic(local(phone)), t);
        await expect(page).toHaveURL(`${openURL}/welcome?next=%2Fprofile`);
        expect(await sessionCookie(context)).toMatchObject({ httpOnly: true, sameSite: "Lax" });
        expect(await usersOf(phone)).toHaveLength(1);
      });
    });
  }

  test(`open sign-in in ${locale} fits 320px with 200% text`, async ({ page, context }) => {
    await setLocale(context, openURL, locale);
    await page.setViewportSize({ width: 320, height: 640 });
    const session = await context.newCDPSession(page);
    await session.send("Page.enable");
    await session.send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 13 } });
    await page.goto("/sign-in");
    await page.waitForLoadState("networkidle");
    await expect(page.getByText(t.signIn.openNotice)).toBeVisible();
    await expectFits(page);
    await send(page, "+971501234567", t);
    await expect(alert(page)).toHaveText(t.signIn.errors.numberNotAllowed);
    await expectFits(page);
  });
}

async function person(browser: Browser, phone: string, name: string) {
  const context = await browser.newContext({ baseURL: openURL });
  await setLocale(context, openURL, "en");
  const page = await context.newPage();
  await page.goto("/sign-in");
  await page.waitForLoadState("networkidle");
  await send(page, local(phone));
  await expect(page).toHaveURL(`${openURL}/welcome`);
  await page.getByRole("textbox", { name: en.name.label, exact: true }).fill(name);
  await button(page, en.name.continue).click();
  await expect(page).toHaveURL(`${openURL}/`);
  const [{ id }] = await usersOf(phone);
  return { context, page, id: id as string };
}

test("two people sign in with their numbers and one sends the other a list", async ({ browser }) => {
  const phones = [randomPhone(), randomPhone()];
  const sara = await person(browser, phones[0], "Sara");
  const omar = await person(browser, phones[1], "Omar");
  await db(
    'INSERT INTO "Contact" ("userAId", "userBId") VALUES ($1, $2)',
    [sara.id, omar.id].sort(),
  );

  await sara.page.goto("/lists/new");
  await sara.page.getByLabel(en.lists.newName, { exact: true }).fill("Weekend");
  await button(sara.page, en.lists.create).click();
  await expect(sara.page.getByRole("heading", { level: 1 })).toHaveText("Weekend");
  await sara.page.locator("#add-name").fill("Milk");
  await sara.page.locator("#add-name").press("Enter");
  await expect.poll(() => db('SELECT name FROM "ListItem"')).toEqual([{ name: "Milk" }]);
  await sara.page.getByRole("link", { name: en.lists.send, exact: true }).click();
  await sara.page.getByRole("checkbox", { name: /Omar/ }).check();
  await button(sara.page, en.sending.send).click();
  await expect(sara.page.getByRole("main").getByRole("status")).toHaveText(en.sending.done.sent);

  await omar.page.goto("/");
  const card = omar.page.getByRole("main").locator('a[href*="/inbox/list/"]');
  await card.click();
  await expect(omar.page.getByRole("heading", { level: 1 })).toHaveText("Weekend");
  await button(omar.page, en.sending.accept).click();
  await expect(omar.page.getByRole("main").getByRole("status")).toHaveText(en.sending.done.accepted);

  // Signing in again with another spelling of the number is the same account.
  await omar.context.clearCookies({ name: "session" });
  await omar.page.goto("/sign-in");
  await omar.page.waitForLoadState("networkidle");
  await send(omar.page, `00966 ${arabic(phones[1].slice(4))}`);
  await expect(omar.page).toHaveURL(`${openURL}/`);
  await expect(omar.page.getByRole("main")).toContainText("Weekend");
  expect(await usersOf(phones[1])).toEqual([{ id: omar.id, name: "Omar" }]);
  await sara.context.close();
  await omar.context.close();
});

test("at the hourly limit a new number is told to wait, and an account still signs in", async ({
  page,
  context,
}) => {
  await setLocale(context, openURL, "en");
  const existing = randomPhone();
  await db('INSERT INTO "User" (id, phone, name) VALUES ($1, $2, $3)', [randomUUID(), existing, "Lina"]);
  const filler = Array.from({ length: 50 }, randomPhone);
  await db('INSERT INTO "User" (id, phone) SELECT gen_random_uuid(), unnest($1::text[])', [filler]);
  try {
    await page.goto("/sign-in");
    await page.waitForLoadState("networkidle");
    const phone = randomPhone();
    await send(page, local(phone));
    await expect(alert(page)).toHaveText(en.signIn.errors.tooManyTries);
    await expect(phoneField(page)).toHaveValue(local(phone));
    expect(await usersOf(phone)).toEqual([]);

    await send(page, local(existing));
    await expect(page).toHaveURL(`${openURL}/`);
  } finally {
    await db('DELETE FROM "User" WHERE phone = ANY($1)', [filler]);
  }
});

test("the servers in the other modes refuse the open mode's own request", async ({
  page,
  context,
  playwright,
}) => {
  await setLocale(context, openURL, "en");
  await page.goto("/sign-in");
  await page.waitForLoadState("networkidle");
  const phone = randomPhone();
  const sent = page.waitForRequest((r) => Boolean(r.headers()["next-action"]));
  await send(page, local(phone));
  const request = await sent;
  await expect(page).toHaveURL(`${openURL}/welcome`);

  // The same build serves every mode, so the action has the same ID on each.
  const codeURL = test.info().config.projects[0].use.baseURL!;
  for (const [target, allowed] of [[openURL, true], [codeURL, false], [firebaseURL, false]] as const) {
    const client = await playwright.request.newContext();
    const headers = await request.allHeaders();
    delete headers.cookie;
    const response = await client.post(`${target}/sign-in`, {
      headers: { ...headers, origin: target, referer: `${target}/sign-in`, host: new URL(target).host },
      data: request.postDataBuffer()!,
      maxRedirects: 0,
    });
    const cookies = response.headersArray().filter((h) => h.name.toLowerCase() === "set-cookie");
    expect(cookies.some((h) => h.value.startsWith("session=")), target).toBe(allowed);
    if (!allowed) {
      expect(response.status(), target).toBe(200);
      expect(await response.text(), target).toContain('"error":"unavailable"');
    }
    await client.dispose();
  }
  expect(await query('SELECT 1 FROM "User" WHERE phone = $1', [phone])).toEqual([]);
});

for (const [mode, url] of [["code", undefined], ["firebase", firebaseURL]] as const) {
  test(`the ${mode} mode page has no notice and no sign-in without a code`, async ({ page, context }) => {
    const target = url ?? test.info().config.projects[0].use.baseURL!;
    await setLocale(context, target, "en");
    await page.goto(`${target}/sign-in`);
    await expect(button(page, en.signIn.sendCode)).toBeVisible();
    await expect(page.getByText(en.signIn.openNotice)).toHaveCount(0);
    await expect(button(page, en.signIn.title)).toHaveCount(0);
  });
}
