import { expect, type BrowserContext, type Page } from "@playwright/test";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createServer, type AddressInfo } from "node:net";

import { ar } from "../src/i18n/messages/ar";
import { en } from "../src/i18n/messages/en";
import { firebaseURL, projectId, stubOptions } from "./firebase/settings";
import { serverLog, test } from "./firebase/stubs";
import {
  createSession,
  lowContrastTexts,
  query,
  randomPhone,
  setCode,
  setLocale,
} from "./helpers";

// Sign-in with SIGN_IN_MODE=firebase, on the second server. reCAPTCHA and
// Firebase are stubbed (e2e/firebase/); nothing here reaches Google.

test.use({ baseURL: firebaseURL });

const messages = { en, ar };
const arabic = (digits: string) => digits.replace(/\d/g, (d) => "٠١٢٣٤٥٦٧٨٩"[Number(d)]);
const local = (phone: string) => `0${phone.slice(4)}`;

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const alert = (page: Page) => page.getByRole("main").getByRole("alert");
const phoneField = (page: Page) => page.locator("#phone");
const codeField = (page: Page) => page.locator("#code");
const sessionCookie = async (context: BrowserContext) =>
  (await context.cookies()).find(({ name }) => name === "session");

async function open(page: Page, path = "/sign-in") {
  await page.goto(path);
  await page.waitForLoadState("networkidle");
}
async function send(page: Page, phone: string, t = en) {
  await phoneField(page).fill(phone);
  await button(page, t.signIn.sendCode).click();
}
async function enter(page: Page, code: string, t = en) {
  await codeField(page).fill(code);
  await button(page, t.signIn.verify).click();
}
async function toCodeStep(page: Page, phone = randomPhone(), t = en) {
  await send(page, local(phone), t);
  await expect(codeField(page)).toBeVisible();
  return phone;
}
/** The message is there as an alert, and the field to fill in has the focus. */
async function expectError(page: Page, text: string, invalid: boolean) {
  await expect(alert(page)).toHaveText(text);
  const field = (await codeField(page).count()) ? codeField(page) : phoneField(page);
  await expect(field).toBeFocused();
  await expect(field).toHaveAccessibleDescription(text);
  await expect(field).toHaveAttribute("aria-invalid", String(invalid));
}
const recaptcha = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { stubRecaptcha: { renders: number; resets: number } }).stubRecaptcha,
  );
const setCaptcha = (page: Page, mode: string) =>
  page.evaluate((mode) => void Object.assign(window, { stubCaptcha: mode }), mode);
/** A mark that is lost if the page is loaded again. */
const mark = (page: Page) => page.evaluate(() => void Object.assign(window, { samePage: true }));
const marked = (page: Page) =>
  page.evaluate(() => (window as { samePage?: boolean }).samePage === true);
function actions(page: Page) {
  const sent: string[] = [];
  page.on("request", (r) => void (r.headers()["next-action"] && sent.push(r.url())));
  return sent;
}
const hint = (page: Page) => page.locator("#sign-in-cancelled");
/** Two taps before the page has had time to take the button away. */
async function cancelTwice(page: Page, t = en) {
  await button(page, t.signIn.cancel).evaluate((element: HTMLElement) => {
    element.click();
    element.click();
  });
  await expect(button(page, t.signIn.cancel)).toHaveCount(0);
}
/**
 * Holds back, or fails, the download of the script files that hold the Firebase
 * SDK.
 */
async function gateSdk(page: Page) {
  let release = () => {};
  let gate = Promise.resolve();
  const sdk = {
    asked: 0,
    fail: false,
    hold() {
      gate = new Promise<void>((done) => (release = done));
    },
    release: () => release(),
  };
  await page.route("**/_next/static/**/*.js", async (route) => {
    const response = await route.fetch();
    const body = await response.text();
    if (body.includes("identitytoolkit")) {
      sdk.asked += 1;
      if (sdk.fail) return route.abort();
      await gate;
    }
    return route.fulfill({ response, body });
  });
  return sdk;
}
/** Long enough for an answer that was let go to have had its effect. */
const settle = (page: Page) => page.waitForTimeout(500);

test.beforeEach(async ({ context }) => {
  await setLocale(context, firebaseURL, "en");
});

for (const locale of ["en", "ar"] as const) {
  const t = messages[locale];

  test.describe(`in ${locale}`, () => {
    test.beforeEach(async ({ context }) => {
      await setLocale(context, firebaseURL, locale);
    });

    test("a new account signs in and goes on to the wanted page without a reload", async ({
      page,
      context,
      stub,
    }) => {
      const phone = randomPhone();
      await open(page, "/sign-in?next=%2Fprofile");
      await mark(page);
      await expect(page.getByRole("combobox").locator("option")).toHaveCount(1);
      await expect(page.getByRole("combobox")).toHaveValue("SA");
      await expect(phoneField(page)).toHaveAttribute("type", "tel");
      await expect(phoneField(page)).toHaveAttribute("dir", "ltr");
      // Nothing of Google's is asked before it is needed.
      expect(stub.google).toEqual([]);
      expect(await lowContrastTexts(page)).toEqual([]);

      await send(page, arabic(local(phone)), t);
      await expect(codeField(page)).toBeFocused();
      await expect(codeField(page)).toHaveAttribute("autocomplete", "one-time-code");
      await expect(codeField(page)).toHaveAttribute("inputmode", "numeric");
      await expect(page.getByRole("status")).toContainText(phone);
      expect(stub.sms).toMatchObject([{ phone, locale }]);
      expect(await lowContrastTexts(page)).toEqual([]);

      await enter(page, arabic(stub.code), t);

      await expect(page).toHaveURL(`${firebaseURL}/welcome?next=%2Fprofile`);
      expect(await marked(page)).toBe(true);
      expect(stub.checks).toEqual([{ code: stub.code, session: "session-1" }]);
      await page.getByRole("textbox", { name: t.name.label, exact: true }).fill("Sara");
      await button(page, t.name.continue).click();
      await expect(page).toHaveURL(`${firebaseURL}/profile`);
      expect(await sessionCookie(context)).toMatchObject({ httpOnly: true, sameSite: "Lax" });
      const users = await query<{ n: number }>(
        `SELECT count(*)::int AS n FROM "User" u JOIN "Session" s ON s."userId" = u.id
         WHERE u.phone = $1`,
        [phone],
      );
      expect(users).toEqual([{ n: 1 }]);
    });

    test("an existing account signs in to its own user, and nothing stays in the browser", async ({
      page,
      stub,
    }) => {
      const user = await createSession("Omar");
      const printed: string[] = [];
      page.on("console", (m) => printed.push(m.text()));
      page.on("pageerror", (e) => printed.push(`PAGEERROR ${e.message}`));
      await open(page, "/sign-in?next=%2Finbox");
      await mark(page);
      await send(page, local(user.phone), t);
      await enter(page, stub.code, t);

      await expect(page).toHaveURL(`${firebaseURL}/inbox`);
      await expect(page.getByRole("navigation")).toBeVisible();
      expect(await marked(page)).toBe(true);
      expect(await query('SELECT id FROM "User" WHERE phone = $1', [user.phone])).toEqual([
        { id: user.userId },
      ]);
      expect(await query('SELECT 1 FROM "Session" WHERE "userId" = $1', [user.userId])).toHaveLength(2);

      const kept = await page.evaluate(async () => {
        const records: unknown[] = [];
        for (const { name } of await indexedDB.databases()) {
          const db = await new Promise<IDBDatabase>((done) => {
            const request = indexedDB.open(name!);
            request.onsuccess = () => done(request.result);
          });
          for (const store of db.objectStoreNames) {
            records.push(...(await new Promise<unknown[]>((done) => {
              const request = db.transaction(store).objectStore(store).getAll();
              request.onsuccess = () => done(request.result);
            })));
          }
          db.close();
        }
        return {
          local: Object.entries(localStorage),
          session: Object.entries(sessionStorage),
          records,
          cookies: document.cookie,
        };
      });
      expect(kept.local).toEqual([]);
      expect(kept.session).toEqual([]);
      // The SDK keeps a usage record of its own; nothing of the sign-in is in it.
      const records = JSON.stringify(kept.records);
      for (const secret of [user.phone.slice(4), "eyJ", "e2e-uid", "stub-refresh", stub.code]) {
        expect(records).not.toContain(secret);
      }
      expect(kept.cookies).not.toContain("eyJ");
      expect(printed.filter((line) => line.startsWith("PAGEERROR"))).toEqual([]);
    });

    test("numbers that are not Saudi mobiles send nothing", async ({ page, stub }) => {
      await open(page);
      for (const bad of ["123", "0112345678", "+12025550123", "+971501234567", "٠٥٠١٢", "hello"]) {
        await send(page, bad, t);
        await expectError(page, t.signIn.errors.invalidPhone, true);
        await expect(phoneField(page)).toHaveValue(bad);
      }
      expect(stub.sms).toEqual([]);
      expect(stub.google).toEqual([]);
    });

    test("Cancel after the number was sent says that its code will not work", async ({
      page,
      stub,
    }) => {
      await page.clock.install();
      await open(page);
      const release = stub.hold("send");
      const phone = local(randomPhone());
      await send(page, phone, t);
      await expect.poll(() => stub.sms.length).toBe(1);
      await page.clock.runFor(9_000);
      await cancelTwice(page, t);

      await expect(hint(page)).toHaveText(t.signIn.cancelled);
      await expect(hint(page)).toHaveRole("status");
      await expect(phoneField(page)).toHaveAccessibleDescription(t.signIn.cancelled);
      await expect(phoneField(page)).toHaveValue(phone);
      await expect(alert(page)).toHaveCount(0);
      await expect(button(page, t.signIn.sendCode)).toBeEnabled();
      release();
      await settle(page);
      await expect(codeField(page)).toHaveCount(0);
      await expect(hint(page)).toHaveText(t.signIn.cancelled);

      await button(page, t.signIn.sendCode).click();
      await expect(codeField(page)).toBeVisible();
      await expect(hint(page)).toHaveCount(0);
      expect(stub.sms).toHaveLength(2);
    });

    test("Cancel of a resend says that a newer code will not work", async ({ page, stub }) => {
      await page.clock.install();
      await open(page);
      await toCodeStep(page, randomPhone(), t);
      await page.clock.fastForward("01:01");
      const release = stub.hold("send");
      await button(page, t.signIn.resend).click();
      await expect.poll(() => stub.sms.length).toBe(2);
      await page.clock.runFor(9_000);
      await cancelTwice(page, t);

      await expect(hint(page)).toHaveText(t.signIn.resendCancelled);
      await expect(hint(page)).toHaveRole("status");
      await expect(codeField(page)).toHaveAccessibleDescription(t.signIn.resendCancelled);
      await expect(alert(page)).toHaveCount(0);
      await expect(button(page, t.signIn.resend)).toBeEnabled();
      release();
      await settle(page);

      await button(page, t.signIn.resend).click();
      await expect(button(page, t.signIn.resend)).toBeDisabled();
      await expect(codeField(page)).toBeFocused();
      await expect(hint(page)).toHaveCount(0);
      expect(stub.sms).toHaveLength(3);
    });

    test("the terms open in a new tab, and the code step stays", async ({ page, context }) => {
      await open(page);
      const phone = await toCodeStep(page, randomPhone(), t);
      const sentence = page.getByRole("main").locator("p").filter({ hasText: "reCAPTCHA" });
      await expect(sentence).toHaveText(
        locale === "ar"
          ? "هذا الموقع محمي بواسطة reCAPTCHA وتنطبق عليه سياسة الخصوصية وبنود الخدمة من Google."
          : "This site is protected by reCAPTCHA and the Google Privacy Policy and Terms of Service apply.",
      );

      for (const [name, url] of [
        [t.signIn.recaptcha.privacy, "https://policies.google.com/privacy"],
        [t.signIn.recaptcha.terms, "https://policies.google.com/terms"],
      ]) {
        const opened = context.waitForEvent("page");
        await page.getByRole("link", { name, exact: true }).click();
        const tab = await opened;
        await expect(tab).toHaveURL(url);
        // The new tab cannot reach back into the sign-in page.
        expect(await tab.evaluate(() => window.opener)).toBeNull();
        await tab.close();
        await expect(codeField(page)).toBeVisible();
        await expect(page.getByRole("status")).toContainText(phone);
      }
    });

    test("without JavaScript says to turn it on, and shows no form", async ({ browser }) => {
      const context = await browser.newContext({ javaScriptEnabled: false, baseURL: firebaseURL });
      await setLocale(context, firebaseURL, locale);
      const page = await context.newPage();
      await page.goto("/sign-in");

      // Playwright's text search passes over <noscript>.
      await expect(page.getByRole("main").locator("noscript p")).toBeVisible();
      await expect(page.getByRole("main").locator("noscript p")).toHaveText(t.signIn.needsJavaScript);
      await expect(phoneField(page)).toBeHidden();
      await expect(button(page, t.signIn.sendCode)).toBeHidden();
      await expect(page.getByRole("link", { name: t.signIn.recaptcha.terms })).toBeHidden();
      await context.close();
    });

    test("fits 320px with 200% text, with the reCAPTCHA text and links shown", async ({
      page,
      stub,
    }) => {
      await page.setViewportSize({ width: 320, height: 640 });
      await page.clock.install();
      const session = await page.context().newCDPSession(page);
      await session.send("Page.enable");

      async function check(step: string) {
        for (const standard of [16, 32]) {
          await session.send("Page.setFontSizes", { fontSizes: { standard, fixed: 13 } });
          const overflow = await page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
          );
          expect(overflow, `${step} at ${standard}px`).toBeLessThanOrEqual(0);
          const main = page.getByRole("main");
          await expect(main).toContainText(t.signIn.recaptcha.protected);
          await expect(main).toContainText("reCAPTCHA");
          await expect(main).toContainText("Google");
          for (const [name, href] of [
            [t.signIn.recaptcha.privacy, "https://policies.google.com/privacy"],
            [t.signIn.recaptcha.terms, "https://policies.google.com/terms"],
          ]) {
            const link = page.getByRole("link", { name, exact: true });
            await expect(link).toBeVisible();
            await expect(link).toHaveAttribute("href", href);
            const box = (await link.boundingBox())!;
            expect(box.x, `${step}: ${name}`).toBeGreaterThanOrEqual(0);
            expect(box.x + box.width, `${step}: ${name}`).toBeLessThanOrEqual(320);
          }
          for (const control of await main.locator("button, select, input").all()) {
            expect((await control.boundingBox())!.height, step).toBeGreaterThanOrEqual(44);
          }
        }
      }

      await open(page);
      await check("phone step");
      stub.captcha = "hang";
      await send(page, local(randomPhone()), t);
      await page.clock.runFor(9_000);
      await expect(button(page, t.signIn.cancel)).toBeVisible();
      // The badge of an open check is hidden.
      await expect(page.locator(".grecaptcha-badge")).toHaveCount(1);
      await expect(page.locator(".grecaptcha-badge")).toBeHidden();
      await check("while sending, with Cancel");
      await button(page, t.signIn.cancel).click();
      await expect(button(page, t.signIn.cancel)).toHaveCount(0);
      await setCaptcha(page, "solve");
      await toCodeStep(page, randomPhone(), t);
      await check("code step");
      await enter(page, "000000", t);
      await expect(alert(page)).toHaveText(t.signIn.errors.wrongCode);
      await check("code step with an error");
    });

    test("signing in again keeps unsaved changes", async ({ page, context, stub }) => {
      const user = await createSession();
      const listId = randomUUID();
      await query(
        'INSERT INTO "GroceryList" (id, "ownerId", name, "updatedAt") VALUES ($1, $2, $3, now())',
        [listId, user.userId, "Weekly"],
      );
      await context.addCookies([{ name: "session", value: user.token, url: firebaseURL }]);
      await open(page, `/lists/${listId}`);
      await mark(page);
      await query('DELETE FROM "Session" WHERE "userId" = $1', [user.userId]);
      await page.locator("#add-name").fill("Secret eggs");
      await page.locator("#add-name").press("Enter");
      await expect(page).toHaveURL(/\/sign-in\?next=%2Flists%2F/);
      await expect(page.getByRole("status").filter({ hasText: t.signIn.unsaved })).toBeVisible();
      await page.waitForLoadState("networkidle");

      await send(page, local(user.phone), t);
      await enter(page, stub.code, t);

      await expect(page).toHaveURL(`${firebaseURL}/lists/${listId}`);
      expect(await marked(page)).toBe(true);
      const main = page.getByRole("main");
      await expect(main.getByRole("alert")).toContainText("Secret eggs");
      await button(page, t.lists.retry).click();
      await expect
        .poll(() => query('SELECT name FROM "ListItem" WHERE "listId" = $1', [listId]))
        .toEqual([{ name: "Secret eggs" }]);
    });
  });
}

test.describe("sending a code", () => {
  test("a double tap sends one SMS, and a double tap on Sign in checks once", async ({
    page,
    stub,
  }) => {
    const sent = actions(page);
    await open(page);
    stub.delay = 700;
    await phoneField(page).fill(local(randomPhone()));
    await button(page, en.signIn.sendCode).dblclick();
    await expect(codeField(page)).toBeVisible();
    await settle(page);
    expect(stub.sms).toHaveLength(1);

    await codeField(page).fill(stub.code);
    await button(page, en.signIn.verify).dblclick();
    await expect(page).toHaveURL(/\/welcome/);
    expect(stub.checks).toHaveLength(1);
    expect(sent).toHaveLength(1);
  });

  for (const [error, text] of [
    ["QUOTA_EXCEEDED", en.signIn.errors.quota],
    ["TOO_MANY_ATTEMPTS_TRY_LATER", en.signIn.errors.tooManyTries],
    ["OPERATION_NOT_ALLOWED", en.signIn.errors.unavailable],
    ["CAPTCHA_CHECK_FAILED", en.signIn.errors.robotCheck],
    ["USER_DISABLED", en.signIn.errors.numberNotAllowed],
  ]) {
    test(`says what ${error} means, and works on the next try`, async ({ page, stub }) => {
      await open(page);
      stub.fail.send = error;
      const phone = local(randomPhone());
      await send(page, phone);
      await expectError(page, text, false);
      await expect(phoneField(page)).toHaveValue(phone);
      await expect(page.locator(".grecaptcha-badge")).toHaveCount(0);

      delete stub.fail.send;
      await button(page, en.signIn.sendCode).click();
      await expect(codeField(page)).toBeFocused();
      expect(stub.sms).toHaveLength(2);
    });
  }

  test("offline says so, and works once back online", async ({ page, context, stub }) => {
    await open(page);
    await context.setOffline(true);
    stub.offline = true;
    await send(page, local(randomPhone()));
    await expectError(page, en.signIn.errors.offline, false);

    await context.setOffline(false);
    stub.offline = false;
    await button(page, en.signIn.sendCode).click();
    await expect(codeField(page)).toBeVisible();
    expect(stub.sms).toHaveLength(1);
  });

  test("a failed robot check sends nothing, and the next one works", async ({ page, stub }) => {
    await open(page);
    stub.captcha = "error";
    await send(page, local(randomPhone()));
    await expectError(page, en.signIn.errors.robotCheck, false);
    expect(stub.sms).toEqual([]);
    await expect(page.locator(".grecaptcha-badge")).toHaveCount(0);

    await setCaptcha(page, "solve");
    await button(page, en.signIn.sendCode).click();
    await expect(codeField(page)).toBeVisible();
    expect(stub.sms).toHaveLength(1);
  });

  test("a robot check that fails and is passed afterwards sends no SMS", async ({
    page,
    stub,
  }) => {
    stub.captcha = "error";
    await open(page);
    await send(page, local(randomPhone()));
    await expectError(page, en.signIn.errors.robotCheck, false);

    // reCAPTCHA hands out a token after all.
    await page.evaluate(() =>
      (window as unknown as { stubRecaptcha: { solve(): void } }).stubRecaptcha.solve(),
    );
    await settle(page);

    expect(stub.sms).toEqual([]);
    await expect(codeField(page)).toHaveCount(0);
    await expectError(page, en.signIn.errors.robotCheck, false);
  });

  test("a robot check script that does not load can be tried again", async ({ page }) => {
    let block = true;
    await page.route("https://www.google.com/recaptcha/**", (route) =>
      block ? route.abort() : route.fallback(),
    );
    await open(page);
    await send(page, local(randomPhone()));
    await expectError(page, en.signIn.errors.robotCheck, false);

    block = false;
    await button(page, en.signIn.sendCode).click();
    await expect(codeField(page)).toBeVisible();
  });

  test("Cancel appears only when a robot check hangs, and then sending works again", async ({
    page,
    stub,
  }) => {
    await page.clock.install();
    await open(page);
    stub.captcha = "hang";
    await send(page, local(randomPhone()));
    await expect(button(page, en.signIn.sendCode)).toBeDisabled();
    await page.clock.runFor(5_000);
    await expect(button(page, en.signIn.cancel)).toHaveCount(0);
    await page.clock.runFor(4_000);
    await button(page, en.signIn.cancel).click();

    await expect(button(page, en.signIn.cancel)).toHaveCount(0);
    await expect(button(page, en.signIn.sendCode)).toBeEnabled();
    await expect(alert(page)).toHaveCount(0);
    await expect(phoneField(page)).toBeFocused();
    await expect(hint(page)).toHaveCount(0);
    await expect(page.locator(".grecaptcha-badge")).toHaveCount(0);
    expect((await recaptcha(page)).resets).toBe(1);
    expect(stub.sms).toEqual([]);

    await setCaptcha(page, "solve");
    await button(page, en.signIn.sendCode).click();
    await expect(codeField(page)).toBeVisible();
    expect(stub.sms).toHaveLength(1);
  });

  test("an answer that comes after Cancel changes nothing", async ({ page, context, stub }) => {
    const sent = actions(page);
    await page.clock.install();
    await open(page);
    const release = stub.hold("send");
    const phone = local(randomPhone());
    await send(page, phone);
    await expect.poll(() => stub.sms.length).toBe(1);
    await page.clock.runFor(9_000);
    await button(page, en.signIn.cancel).click();
    await expect(button(page, en.signIn.sendCode)).toBeEnabled();

    release();
    await settle(page);

    await expect(codeField(page)).toHaveCount(0);
    await expect(alert(page)).toHaveCount(0);
    await expect(phoneField(page)).toHaveValue(phone);
    await expect(button(page, en.signIn.sendCode)).toBeEnabled();
    expect(sent).toEqual([]);
    expect(await sessionCookie(context)).toBeUndefined();
  });

  test("Cancel while the SDK is still downloading asks for nothing", async ({ page, stub }) => {
    const sdk = await gateSdk(page);
    sdk.hold();
    await page.clock.install();
    await page.goto("/sign-in", { waitUntil: "commit" });
    await send(page, local(randomPhone()));
    await expect.poll(() => sdk.asked).toBeGreaterThan(0);
    await page.clock.runFor(9_000);
    await cancelTwice(page);

    const untouched = async () => {
      await expect(button(page, en.signIn.sendCode)).toBeEnabled();
      await expect(phoneField(page)).toBeEditable();
      await expect(alert(page)).toHaveCount(0);
      await expect(hint(page)).toHaveCount(0);
      await expect(codeField(page)).toHaveCount(0);
      expect(stub.sms).toEqual([]);
      expect(stub.google).toEqual([]);
    };
    await untouched();
    sdk.release();
    await page.waitForLoadState("networkidle");
    await settle(page);
    await untouched();

    await button(page, en.signIn.sendCode).click();
    await expect(codeField(page)).toBeVisible();
    expect(stub.sms).toHaveLength(1);
  });

  test("an SDK that fails to download is downloaded on the next try", async ({ page, stub }) => {
    const sdk = await gateSdk(page);
    sdk.fail = true;
    await open(page);
    await send(page, local(randomPhone()));
    // The Google button has an error of its own, as it loads the SDK too.
    const error = page.locator("#sign-in-error");
    await expect(error).toHaveText(en.signIn.errors.unavailable);
    await expect(error).toHaveRole("alert");
    await expect(phoneField(page)).toBeFocused();
    await expect(phoneField(page)).toHaveAccessibleDescription(en.signIn.errors.unavailable);
    await expect(phoneField(page)).toHaveAttribute("aria-invalid", "false");
    await expect(button(page, en.signIn.sendCode)).toBeEnabled();
    expect(sdk.asked).toBeGreaterThan(0);
    expect(stub.sms).toEqual([]);

    sdk.fail = false;
    await button(page, en.signIn.sendCode).click();
    await expect(codeField(page)).toBeVisible();
    expect(stub.sms).toHaveLength(1);
  });

  for (const late of ["the robot check script loads", "the puzzle is solved"] as const) {
    test(`no SMS is sent if ${late} after Cancel`, async ({ page, stub }) => {
      await page.clock.install();
      await open(page);
      const script = late === "the robot check script loads";
      const release = script ? stub.hold("script") : undefined;
      if (!script) stub.captcha = "hang";
      await send(page, local(randomPhone()));
      await expect.poll(() => stub.google.some((url) => url.includes("api.js"))).toBe(true);
      if (!script) await expect(page.locator(".grecaptcha-badge")).toHaveCount(1);
      await page.clock.runFor(9_000);
      await cancelTwice(page);
      await expect(button(page, en.signIn.sendCode)).toBeEnabled();

      if (release) release();
      else {
        await page.evaluate(() =>
          (window as unknown as { stubRecaptcha: { solve: () => void } }).stubRecaptcha.solve(),
        );
      }
      await page.clock.runFor(1_000);
      await settle(page);

      expect(stub.sms).toEqual([]);
      await expect(codeField(page)).toHaveCount(0);
      await expect(alert(page)).toHaveCount(0);
      await expect(hint(page)).toHaveCount(0);
      await expect(page.locator(".grecaptcha-badge")).toHaveCount(0);

      if (!script) await setCaptcha(page, "solve");
      await button(page, en.signIn.sendCode).click();
      await page.clock.runFor(1_000);
      await expect(codeField(page)).toBeVisible();
      expect(stub.sms).toHaveLength(1);
    });
  }

  test("a resend can be cancelled: the first code still works, and a late answer is ignored", async ({
    page,
    stub,
  }) => {
    await page.clock.install();
    await open(page);
    await toCodeStep(page);
    await page.clock.fastForward("01:01");
    const release = stub.hold("send");
    await button(page, en.signIn.resend).click();
    await expect.poll(() => stub.sms.length).toBe(2);
    await page.clock.runFor(9_000);
    await button(page, en.signIn.cancel).click();
    await expect(button(page, en.signIn.resend)).toBeEnabled();
    await expect(alert(page)).toHaveCount(0);
    release();
    await settle(page);

    await enter(page, stub.code);

    await expect(page).toHaveURL(/\/welcome/);
    expect(stub.checks).toEqual([{ code: stub.code, session: "session-1" }]);
  });

  test("a late answer after Cancel and change number does not bring back the code step", async ({
    page,
    stub,
  }) => {
    await page.clock.install();
    await open(page);
    const phone = await toCodeStep(page);
    await page.clock.fastForward("01:01");
    const release = stub.hold("send");
    await button(page, en.signIn.resend).click();
    await expect.poll(() => stub.sms.length).toBe(2);
    await page.clock.runFor(9_000);
    await expect(button(page, en.signIn.changeNumber)).toBeDisabled();
    await button(page, en.signIn.cancel).click();
    await expect(hint(page)).toHaveText(en.signIn.resendCancelled);
    await button(page, en.signIn.changeNumber).click();
    await expect(phoneField(page)).toBeFocused();
    await expect(hint(page)).toHaveCount(0);

    release();
    await settle(page);

    await expect(codeField(page)).toHaveCount(0);
    await expect(phoneField(page)).toHaveValue(phone);
    await expect(alert(page)).toHaveCount(0);
  });

  test("a new code can be asked for after a minute, with a new robot check", async ({
    page,
    stub,
  }) => {
    await page.clock.install();
    await open(page);
    const phone = await toCodeStep(page);
    await expect(button(page, en.signIn.resend)).toBeDisabled();
    await expect(button(page, en.signIn.resend)).toHaveAccessibleDescription(/(1:00|0:\d\d)/);
    await page.clock.fastForward("00:30");
    await expect(button(page, en.signIn.resend)).toBeDisabled();
    await page.clock.fastForward("00:31");
    await expect(button(page, en.signIn.resend)).toBeEnabled();

    await button(page, en.signIn.resend).click();

    await expect(button(page, en.signIn.resend)).toHaveAccessibleDescription(/(1:00|0:\d\d)/);
    await expect(button(page, en.signIn.resend)).toBeDisabled();
    await expect(codeField(page)).toBeFocused();
    expect(stub.sms.map((sms) => sms.phone)).toEqual([phone, phone]);
    expect((await recaptcha(page)).renders).toBe(2);
    await expect(page.locator(".grecaptcha-badge")).toHaveCount(0);

    await enter(page, stub.code);
    await expect(page).toHaveURL(/\/welcome/);
    expect(stub.checks.at(-1)!.session).toBe("session-2");
  });

  test("change number keeps the number, focuses it and sends nothing", async ({ page, stub }) => {
    await open(page);
    const phone = await toCodeStep(page);
    await button(page, en.signIn.changeNumber).click();
    await expect(phoneField(page)).toHaveValue(phone);
    await expect(phoneField(page)).toBeFocused();
    await expect(alert(page)).toHaveCount(0);
    expect(stub.sms).toHaveLength(1);

    const other = await toCodeStep(page);
    await enter(page, stub.code);
    await expect(page).toHaveURL(/\/welcome/);
    expect(await query('SELECT 1 FROM "User" WHERE phone = $1', [other])).toHaveLength(1);
    expect(await query('SELECT 1 FROM "User" WHERE phone = $1', [phone])).toHaveLength(0);
  });
});

test.describe("checking the code", () => {
  test("something that is not 6 digits is not sent to Firebase", async ({ page, stub }) => {
    await open(page);
    await toCodeStep(page);
    for (const bad of ["123", "1234567", "12345a"]) {
      await enter(page, bad);
      await expectError(page, en.signIn.errors.invalidCode, true);
    }
    expect(stub.checks).toEqual([]);
  });

  for (const [error, text, invalid] of [
    ["INVALID_CODE", en.signIn.errors.wrongCode, true],
    ["SESSION_EXPIRED", en.signIn.errors.expired, false],
    ["TOO_MANY_ATTEMPTS_TRY_LATER", en.signIn.errors.tooManyTries, false],
    ["QUOTA_EXCEEDED", en.signIn.errors.quota, false],
  ] as const) {
    test(`says what ${error} means, and does not sign in`, async ({ page, context, stub }) => {
      const sent = actions(page);
      await open(page);
      await toCodeStep(page);
      stub.fail.code = error;
      await enter(page, stub.code);
      await expectError(page, text, invalid);
      expect(sent).toEqual([]);
      expect(await sessionCookie(context)).toBeUndefined();

      delete stub.fail.code;
      await enter(page, stub.code);
      await expect(page).toHaveURL(/\/welcome/);
      expect(stub.sms).toHaveLength(1);
    });
  }

  test("offline says so, and the same code works once back online", async ({
    page,
    context,
    stub,
  }) => {
    await open(page);
    await toCodeStep(page);
    await context.setOffline(true);
    stub.offline = true;
    await enter(page, stub.code);
    await expectError(page, en.signIn.errors.offline, false);

    await context.setOffline(false);
    stub.offline = false;
    await enter(page, stub.code);
    await expect(page).toHaveURL(/\/welcome/);
  });

  test("if our server cannot sign in, trying again asks Firebase and the SMS nothing new", async ({
    page,
    context,
    stub,
  }) => {
    const user = await createSession();
    // Only this user's new sessions fail, so that other tests are not touched.
    const name = `e2e_refuse_${user.userId.replaceAll("-", "")}`;
    await query(
      `CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql
       AS $$ BEGIN RAISE EXCEPTION 'e2e'; END $$`,
    );
    try {
      await query(
        `CREATE TRIGGER ${name} BEFORE INSERT ON "Session" FOR EACH ROW
         WHEN (NEW."userId" = '${user.userId}') EXECUTE FUNCTION ${name}()`,
      );
      await open(page, "/sign-in?next=%2Finbox");
      await toCodeStep(page, user.phone);
      await enter(page, arabic(stub.code));
      await expectError(page, en.signIn.errors.unavailable, false);
      await expect(codeField(page)).toHaveValue(arabic(stub.code));
      expect(await sessionCookie(context)).toBeUndefined();
    } finally {
      await query(`DROP FUNCTION IF EXISTS ${name}() CASCADE`);
    }

    await button(page, en.signIn.verify).click();

    await expect(page).toHaveURL(`${firebaseURL}/inbox`);
    expect(stub.sms).toHaveLength(1);
    expect(stub.checks).toHaveLength(1);
  });

  test("if our server cannot be reached, trying again sends no new SMS", async ({ page, stub }) => {
    await open(page);
    await toCodeStep(page);
    let block = true;
    await page.route("**/sign-in", (route) =>
      block && route.request().headers()["next-action"] ? route.abort() : route.fallback(),
    );
    await enter(page, stub.code);
    await expectError(page, en.signIn.errors.unavailable, false);
    await expect(codeField(page)).toHaveValue(stub.code);

    block = false;
    await button(page, en.signIn.verify).click();
    await expect(page).toHaveURL(/\/welcome/);
    expect(stub.sms).toHaveLength(1);
    expect(stub.checks).toHaveLength(1);
  });

  for (const [what, claims, text] of [
    ["too old a sign-in", { auth_time: Math.floor(Date.now() / 1000) - 3600 }, en.signIn.errors.startAgain],
    ["a number that is not Saudi", { phone_number: "+971501234567" }, en.signIn.errors.numberNotAllowed],
  ] as const) {
    test(`a token with ${what} goes back to the number`, async ({ page, context, stub }) => {
      await open(page);
      const phone = await toCodeStep(page);
      stub.claims = claims;
      await enter(page, stub.code);
      await expectError(page, text, false);
      await expect(phoneField(page)).toHaveValue(phone);
      expect(await sessionCookie(context)).toBeUndefined();

      // Nothing of the refused sign-in is used again.
      stub.claims = {};
      await button(page, en.signIn.sendCode).click();
      await expect(codeField(page)).toHaveValue("");
      await enter(page, stub.code);
      await expect(page).toHaveURL(/\/welcome/);
      expect(stub.checks).toHaveLength(2);
    });
  }
});

test.describe("leaving the page", () => {
  /**
   * Comes to the sign-in page from inside the app, with a session that has
   * ended, so that Back and Forward replace the form without a reload.
   */
  async function arrive(page: Page, context: BrowserContext) {
    const user = await createSession();
    await context.addCookies([{ name: "session", value: user.token, url: firebaseURL }]);
    await open(page, "/inbox");
    await mark(page);
    await query('DELETE FROM "Session" WHERE "userId" = $1', [user.userId]);
    await page.getByRole("navigation").locator('a[href="/profile"]').click();
    await expect(page).toHaveURL(`${firebaseURL}/sign-in?next=%2Fprofile`);
    await expect(phoneField(page)).toBeVisible();
    await page.waitForLoadState("networkidle");
    // The cookie of the ended session is not what is looked for below.
    await context.clearCookies({ name: "session" });
  }
  /** To another page, and so to a new form: what was typed is gone. */
  async function leave(page: Page) {
    await phoneField(page).or(codeField(page)).fill("left");
    await page.goBack();
    await expect(page).toHaveURL(`${firebaseURL}/sign-in?next=%2Finbox`);
    await expect(phoneField(page)).toHaveValue("");
    await page.waitForLoadState("networkidle");
  }
  async function expectUntouched(page: Page) {
    expect(await marked(page)).toBe(true);
    await expect(codeField(page)).toHaveCount(0);
    await expect(alert(page)).toHaveCount(0);
    await expect(phoneField(page)).toHaveValue("");
    await expect(button(page, en.signIn.sendCode)).toBeEnabled();
    await expect(page.locator(".grecaptcha-badge")).toHaveCount(0);
  }
  async function comeBack(page: Page) {
    await page.goForward();
    await expect(page).toHaveURL(`${firebaseURL}/sign-in?next=%2Fprofile`);
    await page.waitForLoadState("networkidle");
    await expectUntouched(page);
  }

  for (const stage of ["script", "send"] as const) {
    test(`while the ${stage === "send" ? "SMS is being sent" : "robot check loads"}, and coming back`, async ({
      page,
      context,
      stub,
    }) => {
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await arrive(page, context);
      const release = stub.hold(stage);
      await send(page, local(randomPhone()));
      await expect
        .poll(() =>
          stage === "send" ? stub.sms.length : stub.google.filter((u) => u.includes("api.js")).length,
        )
        .toBe(1);

      await leave(page);
      release();
      await settle(page);
      await expectUntouched(page);
      await comeBack(page);

      await toCodeStep(page);
      await enter(page, stub.code);
      await expect(page).toHaveURL(/\/welcome/);
      expect(errors).toEqual([]);
    });
  }

  test("while the code is being checked does not sign in", async ({ page, context, stub }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await arrive(page, context);
    await toCodeStep(page);
    const release = stub.hold("code");
    await enter(page, stub.code);
    await expect.poll(() => stub.checks.length).toBe(1);

    await leave(page);
    const sent = actions(page);
    release();
    await expect.poll(() => stub.tokens.length).toBe(1);
    await settle(page);

    await expectUntouched(page);
    await expect(page).toHaveURL(`${firebaseURL}/sign-in?next=%2Finbox`);
    expect(sent).toEqual([]);
    expect(await sessionCookie(context)).toBeUndefined();
    await comeBack(page);
    await toCodeStep(page);
    await enter(page, stub.code);
    await expect(page).toHaveURL(/\/welcome/);
    expect(errors).toEqual([]);
  });
});

test("no number, code or token is printed by the browser or the server", async ({ page, stub }) => {
  const printed: string[] = [];
  page.on("console", (m) => printed.push(m.text()));
  page.on("pageerror", (e) => printed.push(e.message));
  const phone = randomPhone();
  await open(page);
  stub.fail.send = "QUOTA_EXCEEDED";
  await send(page, local(phone));
  await expect(alert(page)).toHaveText(en.signIn.errors.quota);
  delete stub.fail.send;
  await toCodeStep(page, phone);
  await enter(page, "000000");
  await expect(alert(page)).toHaveText(en.signIn.errors.wrongCode);
  // Refused by the server, which logs it.
  stub.claims = { auth_time: 1 };
  await enter(page, stub.code);
  await expect(alert(page)).toHaveText(en.signIn.errors.startAgain);
  stub.claims = {};
  await toCodeStep(page, phone);
  await enter(page, stub.code);
  await expect(page).toHaveURL(/\/welcome/);

  // The capture works.
  expect(printed.join("\n")).toContain("auth/invalid-verification-code");
  expect(serverLog()).toContain("A Firebase token was refused");
  for (const text of [printed.join("\n"), serverLog()]) {
    expect(text).not.toContain(phone.slice(4));
    expect(text).not.toContain(stub.code);
    expect(text).not.toContain("eyJ");
    for (const token of stub.tokens) expect(text).not.toContain(token.split(".")[2]);
  }
});

test.describe("missing settings", () => {
  const freePort = () =>
    new Promise<number>((done) => {
      const server = createServer().listen(0, () => {
        const { port } = server.address() as AddressInfo;
        server.close(() => done(port));
      });
    });

  for (const [name, env] of [
    ["FIREBASE_API_KEY", { FIREBASE_API_KEY: "" }],
    ["FIREBASE_PROJECT_ID", { FIREBASE_PROJECT_ID: "" }],
    ["FIREBASE_PROJECT_ID", { FIREBASE_PROJECT_ID: "Bad Project" }],
  ] as const) {
    test(`${JSON.stringify(env)} says that sign-in is not working, and the log says why`, async ({
      page,
      stub,
    }) => {
      const port = await freePort();
      let output = "";
      const server = spawn(
        process.execPath,
        ["node_modules/next/dist/bin/next", "start", "-p", String(port)],
        {
          env: {
            ...process.env,
            DATABASE_URL: process.env.TEST_DATABASE_URL,
            SIGN_IN_MODE: "firebase",
            FIREBASE_PROJECT_ID: projectId,
            FIREBASE_API_KEY: "stub-api-key",
            SMS_SIGN_IN: "on",
            DATABASE_TLS_NAME: "",
            NEXT_TELEMETRY_DISABLED: "1",
            NODE_OPTIONS: stubOptions(),
            E2E_FIREBASE_LOG: "",
            ...env,
          },
        },
      );
      server.stdout.on("data", (chunk) => (output += chunk));
      server.stderr.on("data", (chunk) => (output += chunk));
      const exited = new Promise((done) => server.once("exit", done));
      try {
        const url = `http://localhost:${port}`;
        await expect
          .poll(() => fetch(`${url}/api/health`).then((r) => r.status, () => 0), { timeout: 20_000 })
          .toBe(200);
        await page.context().addCookies([{ name: "locale", value: "en", url }]);
        await page.goto(`${url}/sign-in`);
        await expect(alert(page)).toHaveText(en.signIn.errors.unavailable);
        await expect(phoneField(page)).toHaveCount(0);
        expect(stub.google).toEqual([]);
        expect(output).toContain(name);
        expect(output).not.toContain("E2E_UNEXPECTED_OUTBOUND");
      } finally {
        server.kill();
        await exited;
      }
    });
  }
});

test.describe("what each mode downloads", () => {
  for (const [mode, url] of [
    ["code", "http://localhost:3100"],
    ["firebase", firebaseURL],
  ] as const) {
    test(`${mode} mode ${mode === "code" ? "never asks for" : "asks for"} the Firebase SDK`, async ({
      page,
      stub,
    }) => {
      const scripts: Promise<string>[] = [];
      page.on("response", (r) => {
        if (new URL(r.url()).pathname.endsWith(".js")) scripts.push(r.text());
      });
      await page.context().addCookies([{ name: "locale", value: "en", url }]);
      await page.goto(`${url}/sign-in`);
      await page.waitForLoadState("networkidle");
      const phone = randomPhone();
      await send(page, local(phone));
      await expect(codeField(page)).toBeVisible();
      if (mode === "code") await setCode(phone, stub.code);
      await enter(page, stub.code);
      await expect(page).toHaveURL(/\/welcome/);
      await page.waitForLoadState("networkidle");

      const withSdk = (await Promise.all(scripts)).filter((s) => s.includes("identitytoolkit"));
      if (mode === "code") {
        expect(scripts.length).toBeGreaterThan(0);
        expect(withSdk).toEqual([]);
        expect(stub.google).toEqual([]);
      } else {
        expect(withSdk.length).toBeGreaterThan(0);
      }
    });
  }
});
