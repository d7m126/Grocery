import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { expect, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { Client, type QueryResultRow } from "pg";

import { ar } from "../src/i18n/messages/ar";
import { en } from "../src/i18n/messages/en";

export type Locale = "en" | "ar";

// The same value as in playwright.config.ts.
const AUTH_SECRET = "test-only-secret-not-for-real-use-0123456789";

let phones = 0;

/**
 * A valid Saudi mobile number that no other call of this run returns: the worker
 * and a count within it. The database is emptied before each run.
 */
export const randomPhone = () => {
  const worker = Number(process.env.TEST_WORKER_INDEX ?? 0);
  phones += 1;
  if (worker > 999 || phones > 9999) throw new Error("Out of test phone numbers");
  return `+96650${String(worker * 10_000 + phones).padStart(7, "0")}`;
};

export const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex");

/** Runs one statement on the TEST database, which the app under test uses. */
export async function query<Row extends QueryResultRow>(sql: string, values: unknown[] = []) {
  const client = new Client({ connectionString: process.env.TEST_DATABASE_URL });
  await client.connect();
  try {
    return (await client.query<Row>(sql, values)).rows;
  } finally {
    await client.end();
  }
}

/** A new user with a session, written straight to the database. */
export async function createSession(name: string | null = "Test User") {
  const userId = randomUUID();
  const token = randomBytes(32).toString("base64url");
  const phone = randomPhone();
  await query('INSERT INTO "User" (id, phone, name) VALUES ($1, $2, $3)', [userId, phone, name]);
  await query(
    `INSERT INTO "Session" ("tokenHash", "userId", "expiresAt")
     VALUES ($1, $2, now() + interval '30 days')`,
    [tokenHash(token), userId],
  );
  return { phone, userId, token };
}

/** Signs the browser in as a new user. */
export async function signIn(context: BrowserContext, baseURL: string, name?: string | null) {
  const session = await createSession(name);
  await context.addCookies([{ name: "session", value: session.token, url: baseURL }]);
  return session;
}

/**
 * Makes `code` the current code of a number, since the one that was sent is
 * only in the server's log.
 */
export async function setCode(phone: string, code: string) {
  const hash = createHmac("sha256", AUTH_SECRET).update(`${phone}:${code}`).digest("hex");
  const rows = await query(
    `UPDATE "SignInCode" SET "codeHash" = $2
     WHERE phone = $1 AND "usedAt" IS NULL AND "invalidatedAt" IS NULL RETURNING id`,
    [phone, hash],
  );
  if (rows.length !== 1) throw new Error(`Expected one current code, found ${rows.length}`);
}

/**
 * Signs in on the sign-in page that is shown, without loading it again, so that
 * what the open page keeps survives. `texts` are those of the page's language.
 */
export async function signInOnPage(
  page: Page,
  phone: string,
  texts: { phone: string; sendCode: string; code: string; verify: string },
) {
  await page.waitForLoadState("networkidle");
  await page.getByRole("textbox", { name: texts.phone, exact: true }).fill(`0${phone.slice(4)}`);
  await page.getByRole("button", { name: texts.sendCode, exact: true }).click();
  const code = page.getByRole("textbox", { name: texts.code, exact: true });
  await code.waitFor();
  await setCode(phone, "424242");
  await code.fill("424242");
  await page.getByRole("button", { name: texts.verify, exact: true }).click();
  await page.waitForURL((url) => url.pathname !== "/sign-in");
}

/** Saves the language choice, as the language switch would. */
export async function setLocale(context: BrowserContext, baseURL: string, locale: string) {
  await context.addCookies([{ name: "locale", value: locale, url: baseURL }]);
}

/** Hidden from sight until it has the focus, such as a sheet's button to close it. */
export const isClippedAway = (control: Locator) =>
  control.evaluate((element) => getComputedStyle(element).clipPath === "inset(50%)");

/**
 * A tap on a control of a sheet that is part of the page (without JavaScript):
 * first scrolled to the middle, clear of the bar at the bottom, as a user would.
 */
export async function tapScrolled(control: Locator) {
  await control.evaluate((element) => element.scrollIntoView({ block: "center" }));
  await control.click();
}

/** WCAG contrast of every visible text against the background behind it. */
export async function lowContrastTexts(page: Page) {
  return page.evaluate(() => {
    const rgba = (color: string) => {
      const [r, g, b, a = 1] = color.match(/[\d.]+/g)!.map(Number);
      return { rgb: [r, g, b], a };
    };
    const luminance = (rgb: number[]) => {
      const [r, g, b] = rgb.map((value) => {
        const c = value / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const background = (element: Element | null): number[] => {
      for (; element; element = element.parentElement) {
        const { rgb, a } = rgba(getComputedStyle(element).backgroundColor);
        if (a > 0) return rgb;
      }
      return [255, 255, 255];
    };

    return [...document.body.querySelectorAll<HTMLElement>("*")]
      .filter(
        (element) =>
          element.checkVisibility() &&
          [...element.childNodes].some((n) => n.nodeType === 3 && n.textContent?.trim()) &&
          !["SCRIPT", "STYLE"].includes(element.tagName),
      )
      .map((element) => {
        const style = getComputedStyle(element);
        const [light, dark] = [
          luminance(rgba(style.color).rgb),
          luminance(background(element)),
        ].sort((a, b) => b - a);
        const size = parseFloat(style.fontSize);
        const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
        return {
          text: element.textContent,
          ratio: (light + 0.05) / (dark + 0.05),
          required: large ? 3 : 4.5,
        };
      })
      .filter(({ ratio, required }) => ratio < required);
  });
}

const messages = { en, ar };

/**
 * Makes a list on /lists/new and waits for its page; returns its ID. Also works
 * without JavaScript. With `household`, the list is for the user's household.
 */
export async function createList(page: Page, locale: Locale, name: string, household = false) {
  const t = messages[locale].lists;
  await page.goto("/lists/new");
  await page.getByLabel(t.newName, { exact: true }).fill(name);
  if (household) await page.getByRole("radio", { name: t.forHousehold }).check();
  await page.getByRole("button", { name: t.create, exact: true }).click();
  const path = household ? "household/lists" : "lists";
  await expect(page).toHaveURL(new RegExp(`/${path}/[0-9a-f-]{36}$`));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
  return page.url().split("/").pop()!;
}

/**
 * Switches the language with the switch of the page that is shown: the one at
 * the top for visitors, the row in Profile for someone signed in. The button is
 * named after the language it switches to.
 */
export async function switchLanguage(page: Page, to: Locale, press?: string) {
  const button = page.getByRole("button", { name: messages[to].languageName });
  if (press) await button.press(press);
  else await button.click();
  await expect(page.locator("html")).toHaveAttribute("lang", to);
}

/** Changes the name in the sheet of the Profile page that is shown. */
export async function editName(page: Page, locale: Locale, name: string, js = true) {
  const m = messages[locale];
  // Without JavaScript the sheet is part of the page.
  if (js) await page.getByRole("button", { name: m.profile.edit, exact: true }).click();
  await page.getByRole("textbox", { name: m.name.label, exact: true }).fill(name);
  await page.getByRole("button", { name: m.name.save, exact: true }).click();
}

/**
 * To a page under Profile (/contacts, /household, /inbox) by the tab and the
 * row, without loading the page anew, so that what it keeps survives.
 */
export async function openFromProfile(page: Page, href: "/contacts" | "/household" | "/inbox") {
  await toTabs(page);
  await page.getByRole("navigation").locator('a[href="/profile"]').click();
  await expect(page).toHaveURL(/\/profile$/);
  await page.locator(`main a[href="${href}"]`).click();
  await expect(page).toHaveURL((url) => url.pathname === href);
}

/**
 * The pages of a list and of sending have a bar of their own instead of the
 * tabs. This goes back by the header's arrow, without loading the page anew,
 * until the tabs are there.
 */
export async function toTabs(page: Page) {
  const bar = page.locator("[data-bottom-bar]");
  while (await bar.count()) {
    const back = page.locator("main header a").first();
    const href = (await back.getAttribute("href"))!;
    await back.click();
    await expect(page).toHaveURL((url) => url.pathname === href);
  }
}

/** The one sheet that is open; without JavaScript it is part of the page. */
export const sheet = (page: Page) => page.getByRole("dialog");

/** The field in the bar of a list page. */
export const addField = (page: Page) => page.locator("#add-name");

/** The buttons of the items of one's own list, each opening its sheet. */
export const itemRows = (page: Page) => page.getByRole("main").locator('li > button[id^="open-"]');

export type Details = { name?: string; quantity?: string; unit?: string; note?: string };

/** Fills the fields of the "Edit item" sheet that is open. */
export async function fillItem(page: Page, locale: Locale, { name, quantity, unit, note }: Details) {
  const t = messages[locale].lists;
  const field = (label: string) => sheet(page).getByLabel(label, { exact: true });
  if (name !== undefined) await field(t.itemName).fill(name);
  if (quantity !== undefined) await field(t.quantity).fill(quantity);
  if (unit !== undefined) await field(t.unit).selectOption(unit);
  if (note !== undefined) await field(t.note).fill(note);
}

export async function saveItem(page: Page, locale: Locale) {
  await sheet(page)
    .getByRole("button", { name: messages[locale].lists.save, exact: true })
    .click();
}

/** Changes an item: its sheet is opened by `opener`, filled and saved. */
export async function editItem(page: Page, locale: Locale, opener: Locator, details: Details) {
  await opener.click();
  await expect(sheet(page)).toBeVisible();
  await fillItem(page, locale, details);
  await saveItem(page, locale);
  await expect(sheet(page)).toHaveCount(0);
}

export async function removeItem(page: Page, locale: Locale, opener: Locator) {
  await opener.click();
  await sheet(page)
    .getByRole("button", { name: messages[locale].lists.removeItem, exact: true })
    .click();
}

/** Adds by name, then with details by way of the item's sheet (one's own list). */
export async function addItem(page: Page, locale: Locale, name: string, details?: Details) {
  // The page is there, so that the count is of its items.
  await expect(addField(page)).toBeVisible();
  const before = await itemRows(page).count();
  await addField(page).fill(name);
  await addField(page).press("Enter");
  await expect(itemRows(page)).toHaveCount(before + 1);
  if (details) await editItem(page, locale, itemRows(page).last(), details);
}

/** The sheet with the options of the list, from the header. */
export async function openListOptions(page: Page, locale: Locale) {
  await page
    .getByRole("main")
    .getByRole("button", { name: messages[locale].lists.listOptions, exact: true })
    .click();
  await expect(sheet(page)).toBeVisible();
}

export async function renameList(page: Page, locale: Locale, name: string) {
  const t = messages[locale].lists;
  await openListOptions(page, locale);
  await sheet(page).getByRole("button", { name: t.rename, exact: true }).click();
  await sheet(page).getByLabel(t.renameLabel, { exact: true }).fill(name);
  await sheet(page).getByRole("button", { name: t.save, exact: true }).click();
}

export async function deleteList(page: Page, locale: Locale) {
  const t = messages[locale].lists;
  await openListOptions(page, locale);
  await sheet(page).getByRole("button", { name: t.delete, exact: true }).click();
  await sheet(page).getByRole("button", { name: t.deleteConfirm, exact: true }).click();
}

/** The submit button of the send page, whatever it is named after the ticks. */
export const sendButton = (page: Page) =>
  page.getByRole("main").locator('[data-bottom-bar] button[type="submit"]');

/** On the page after sending, to exactly these people. */
export async function expectSent(page: Page, ...userIds: string[]) {
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === "/sent/done" &&
      url.searchParams.getAll("to").sort().join() === [...userIds].sort().join(),
  );
}
