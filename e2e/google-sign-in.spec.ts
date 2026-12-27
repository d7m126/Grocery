import { expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";

import { ar } from "../src/i18n/messages/ar";
import { en } from "../src/i18n/messages/en";
import { firebaseURL, smsOffURL } from "./firebase/settings";
import { serverLog, test, type Stub } from "./firebase/stubs";
import { createSession, lowContrastTexts, query, randomPhone, setLocale } from "./helpers";

// Sign-in with Google, on the Firebase servers with sign-in by SMS on and off.
// The Google window and Firebase are stubbed (e2e/firebase/).

const messages = { en, ar };
const servers = [
  { sms: "on", url: firebaseURL },
  { sms: "off", url: smsOffURL },
] as const;

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const googleButton = (page: Page, t = en) => button(page, t.signIn.google);
const alert = (page: Page) => page.getByRole("main").getByRole("alert");
const newEmail = () => `e2e.${randomUUID()}@example.com`;

async function open(page: Page, path = "/sign-in") {
  await page.goto(path);
  await page.waitForLoadState("networkidle");
}

const usersOf = (stub: Stub) =>
  query<{ email: string; phone: string | null; googleId: string }>(
    'SELECT email, phone, "googleId" FROM "User" WHERE "googleId" = $1',
    [stub.account.sub],
  );
const hasSession = async (page: Page) =>
  (await page.context().cookies()).some(({ name }) => name === "session");

/** No scrolling sideways at 320px, with normal and doubled text. */
async function expectFits(page: Page, step: string) {
  await page.setViewportSize({ width: 320, height: 640 });
  const session = await page.context().newCDPSession(page);
  await session.send("Page.enable");
  for (const standard of [16, 32]) {
    await session.send("Page.setFontSizes", { fontSizes: { standard, fixed: 13 } });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `${step} at ${standard}px`).toBeLessThanOrEqual(0);
    for (const control of await page.getByRole("main").locator("button").all()) {
      expect((await control.boundingBox())!.height, step).toBeGreaterThanOrEqual(44);
    }
  }
  await session.send("Page.setFontSizes", { fontSizes: { standard: 16, fixed: 13 } });
}

/** Everything that the page could have kept in the browser. */
const kept = (page: Page) =>
  page.evaluate(async () => {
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
    return JSON.stringify({
      local: Object.entries(localStorage),
      session: Object.entries(sessionStorage),
      records,
      cookies: document.cookie,
    });
  });

for (const { sms, url } of servers) {
  for (const locale of ["en", "ar"] as const) {
    const t = messages[locale];

    test.describe(`with SMS ${sms}, in ${locale}`, () => {
      test.use({ baseURL: url });
      test.beforeEach(async ({ context }) => {
        await setLocale(context, url, locale);
      });

      test(`the page ${sms === "on" ? "also has" : "has no"} phone form`, async ({ page, stub }) => {
        const scripts: string[] = [];
        page.on("request", (r) => void scripts.push(r.url()));
        await open(page);

        await expect(page.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
        await expect(googleButton(page, t)).toBeEnabled();
        await expect(alert(page)).toHaveCount(0);
        const main = page.getByRole("main");
        const phoneParts = sms === "on" ? 1 : 0;
        await expect(page.locator("#phone")).toHaveCount(phoneParts);
        await expect(page.getByRole("combobox")).toHaveCount(phoneParts);
        await expect(button(page, t.signIn.sendCode)).toHaveCount(phoneParts);
        await expect(main.getByText(t.signIn.or, { exact: true })).toHaveCount(phoneParts);
        await expect(main.getByRole("link", { name: t.signIn.recaptcha.terms })).toHaveCount(phoneParts);
        if (sms === "off") await expect(main).not.toContainText("reCAPTCHA");
        // Nothing for SMS is asked before a number is sent.
        expect(stub.google).toEqual([]);
        expect(scripts.filter((s) => s.includes("recaptcha"))).toEqual([]);
        expect(await lowContrastTexts(page)).toEqual([]);
        await expectFits(page, "sign-in page");
      });

      test("Continue with Google makes an account with an email and keeps nothing of Firebase", async ({
        page,
        stub,
      }) => {
        const printed: string[] = [];
        page.on("console", (m) => printed.push(m.text()));
        // Longer than the screen is wide, and typed with capitals.
        const email = `a.very.long.address.without.any.breaks.${randomUUID()}@example-company-domain.com`;
        stub.account.email = email.replace("a.very", "A.Very");
        await open(page, "/sign-in?next=%2Fprofile");

        await googleButton(page, t).click();
        await expect(page).toHaveURL(`${url}/welcome?next=%2Fprofile`);
        await page.getByRole("textbox", { name: t.name.label, exact: true }).fill("Sara");
        await button(page, t.name.continue).click();
        await expect(page).toHaveURL(`${url}/profile`);

        const main = page.getByRole("main");
        await expect(main.getByText(t.profile.email, { exact: true })).toBeVisible();
        await expect(main.getByText(t.profile.phone, { exact: true })).toHaveCount(0);
        await expect(main.locator("bdi")).toHaveText(email);
        expect(await usersOf(stub)).toEqual([{ email, phone: null, googleId: stub.account.sub }]);
        expect(stub.popups).toHaveLength(1);
        expect(stub.popups[0].providerId).toBe("google.com");
        expect(stub.popups[0].customParameters).toContain("select_account");
        await page.waitForLoadState("networkidle");
        const stored = await kept(page);
        for (const secret of ["eyJ", "stub-refresh", stub.account.sub, "firebase:authUser", "a.very"]) {
          expect(stored.toLowerCase()).not.toContain(secret.toLowerCase());
        }
        for (const text of [printed.join("\n"), serverLog()]) {
          expect(text).not.toContain("eyJ");
          expect(text.toLowerCase()).not.toContain(email);
        }
        await expectFits(page, "profile");
      });

      test("the errors of a Google sign-in have messages that fit, and leave nobody signed in", async ({
        page,
        stub,
      }) => {
        const owner = newEmail();
        await query('INSERT INTO "User" (id, email, "googleId", name) VALUES ($1, $2, $3, $4)', [
          randomUUID(),
          owner,
          `google-${randomUUID()}`,
          "Owner",
        ]);
        await open(page);
        const cases: [string, () => void][] = [
          [t.signIn.errors.accountDisabled, () => (stub.idpError = "USER_DISABLED")],
          [t.signIn.errors.tooManyTries, () => (stub.idpError = "TOO_MANY_ATTEMPTS_TRY_LATER")],
          [t.signIn.errors.unavailable, () => (stub.idpError = "OPERATION_NOT_ALLOWED")],
          [t.signIn.errors.emailTaken, () => (stub.account.email = owner.toUpperCase())],
          [t.signIn.errors.tryAgain, () => (stub.claims = { email_verified: false })],
        ];
        for (const [text, set] of cases) {
          stub.idpError = undefined;
          stub.claims = {};
          stub.account.email = newEmail();
          set();
          await googleButton(page, t).click();
          await expect(alert(page)).toHaveText(text);
          await expect(googleButton(page, t)).toBeEnabled();
          expect(await hasSession(page)).toBe(false);
        }
        expect(await usersOf(stub)).toEqual([]);
        await expectFits(page, "with an error");

        stub.claims = {};
        stub.account.email = newEmail();
        await googleButton(page, t).click();
        await expect(page).toHaveURL(/\/welcome/);
      });

      test("a blocked window says so, and works once allowed", async ({ page, stub }) => {
        await open(page);
        await page.evaluate(() => {
          const real = window.open;
          Object.assign(window, { allow: () => (window.open = real) });
          window.open = () => null;
        });
        await googleButton(page, t).click();
        await expect(alert(page)).toHaveText(t.signIn.errors.popupBlocked);
        await expect(googleButton(page, t)).toBeEnabled();
        expect(stub.popups).toEqual([]);
        await expectFits(page, "blocked window");

        await page.evaluate(() => (window as unknown as { allow(): void }).allow());
        await googleButton(page, t).click();
        await expect(page).toHaveURL(/\/welcome/);
      });

      test("offline says so without opening a window", async ({ page, context, stub }) => {
        await open(page);
        await context.setOffline(true);
        await googleButton(page, t).click();
        await expect(alert(page)).toHaveText(t.signIn.errors.offline);
        expect(stub.popups).toEqual([]);

        await context.setOffline(false);
        await googleButton(page, t).click();
        await expect(page).toHaveURL(/\/welcome/);
      });

      test("closing the window is quiet", async ({ page, stub }) => {
        const printed: string[] = [];
        page.on("console", (m) => printed.push(m.text()));
        await open(page);
        stub.popup = "close";
        await googleButton(page, t).click();
        // The SDK takes some seconds to notice.
        await expect
          .poll(() => printed.join("\n"), { timeout: 20_000 })
          .toContain("auth/popup-closed-by-user");
        await expect(alert(page)).toHaveCount(0);
        await expect(googleButton(page, t)).toBeEnabled();
        expect(await hasSession(page)).toBe(false);

        stub.popup = "ok";
        await googleButton(page, t).click();
        await expect(page).toHaveURL(/\/welcome/);
      });
    });
  }
}

test.describe("the Google window", () => {
  test.use({ baseURL: smsOffURL });
  test.beforeEach(async ({ context }) => {
    await setLocale(context, smsOffURL, "en");
  });

  test("is opened from the tap itself", async ({ page }) => {
    // Safari only allows a window that is opened in the task of the tap.
    await page.addInitScript(() => {
      let tapped = false;
      addEventListener(
        "click",
        () => {
          tapped = true;
          setTimeout(() => (tapped = false), 0);
        },
        true,
      );
      const real = window.open;
      window.open = function (...args) {
        Object.assign(window, { openedByTap: tapped });
        return real.apply(this, args);
      };
    });
    await open(page);
    const popup = page.waitForEvent("popup");
    await googleButton(page).click();
    await popup;
    await expect
      .poll(() => page.evaluate(() => (window as { openedByTap?: boolean }).openedByTap))
      .not.toBeUndefined();
    expect(await page.evaluate(() => (window as { openedByTap?: boolean }).openedByTap)).toBe(true);
  });

  test("a second tap replaces the first, with one session and no message", async ({ page, stub }) => {
    await open(page);
    stub.popup = "stay";
    const first = page.waitForEvent("popup");
    await googleButton(page).click();
    await first;
    await expect.poll(() => stub.popups.length).toBe(1);
    await expect(googleButton(page)).toBeEnabled();

    stub.popup = "ok";
    await googleButton(page).click();

    await expect(page).toHaveURL(/\/welcome/);
    const sessions = await query(
      'SELECT 1 FROM "Session" s JOIN "User" u ON u.id = s."userId" WHERE u."googleId" = $1',
      [stub.account.sub],
    );
    expect(sessions).toHaveLength(1);
  });

  for (const stage of ["the window is open", "the token is on its way"] as const) {
    test(`leaving the page while ${stage} signs nobody in`, async ({ page, context, stub }) => {
      const open_ = stage === "the window is open";
      // From inside the app, with a session that has ended, so that Back
      // replaces the form without loading the page again.
      const user = await createSession();
      await context.addCookies([{ name: "session", value: user.token, url: smsOffURL }]);
      await open(page, "/inbox");
      await page.evaluate(() => Object.assign(window, { samePage: true }));
      await query('DELETE FROM "Session" WHERE "userId" = $1', [user.userId]);
      await page.getByRole("navigation").locator('a[href="/profile"]').click();
      await expect(page).toHaveURL(`${smsOffURL}/sign-in?next=%2Fprofile`);
      await page.waitForLoadState("networkidle");
      await context.clearCookies({ name: "session" });

      const actions: string[] = [];
      let release = () => {};
      if (open_) stub.popup = "stay";
      else release = stub.hold("code");
      const opened = page.waitForEvent("popup");
      await googleButton(page).click();
      const popup = await opened;
      if (open_) await expect.poll(() => stub.popups.length).toBe(1);
      else await expect.poll(() => stub.tokens.length + Number(popup.isClosed())).toBeGreaterThan(0);

      await page.goBack();
      await expect(page).toHaveURL(`${smsOffURL}/sign-in?next=%2Finbox`);
      await page.waitForLoadState("networkidle");
      page.on("request", (r) => void (r.headers()["next-action"] && actions.push(r.url())));
      if (open_) {
        await popup.evaluate(() => (window as unknown as { finishPopup(): void }).finishPopup());
      } else release();
      await expect.poll(() => stub.tokens.length).toBe(1);
      await page.waitForTimeout(1_000);

      expect(await page.evaluate(() => (window as { samePage?: boolean }).samePage)).toBe(true);
      expect(actions).toEqual([]);
      await expect(page).toHaveURL(`${smsOffURL}/sign-in?next=%2Finbox`);
      await expect(alert(page)).toHaveCount(0);
      await expect(googleButton(page)).toBeEnabled();
      expect(await hasSession(page)).toBe(false);
      expect(await usersOf(stub)).toEqual([]);
    });
  }

  test("a network failure offers to load the page again", async ({ page, stub }) => {
    await open(page);
    await page.route("https://identitytoolkit.googleapis.com/**/accounts:signInWithIdp*", (route) =>
      route.abort("internetdisconnected"),
    );
    await googleButton(page).click();
    await expect(alert(page)).toHaveText(en.signIn.errors.offline);
    await expect(button(page, en.error.retry)).toBeVisible();
    expect(await hasSession(page)).toBe(false);

    await page.unroute("https://identitytoolkit.googleapis.com/**/accounts:signInWithIdp*");
    await button(page, en.error.retry).click();
    await page.waitForLoadState("networkidle");
    await expect(alert(page)).toHaveCount(0);
    await googleButton(page).click();
    await expect(page).toHaveURL(/\/welcome/);
    expect(await usersOf(stub)).toHaveLength(1);
  });

  test("if our server cannot be reached, says so and works on the next tap", async ({ page, stub }) => {
    await open(page);
    let block = true;
    await page.route("**/sign-in", (route) =>
      block && route.request().headers()["next-action"] ? route.abort() : route.fallback(),
    );
    await googleButton(page).click();
    await expect(alert(page)).toHaveText(en.signIn.errors.unavailable);
    await expect(googleButton(page)).toBeEnabled();

    block = false;
    await googleButton(page).click();
    await expect(page).toHaveURL(/\/welcome/);
    expect(await usersOf(stub)).toHaveLength(1);
  });
});

for (const locale of ["en", "ar"] as const) {
  const t = messages[locale];

  test(`an SDK that does not load offers to try again, which loads the page, in ${locale}`, async ({
    page,
    stub,
  }) => {
    await setLocale(page.context(), smsOffURL, locale);
    let fail = true;
    await page.route("**/_next/static/**/*.js", async (route) => {
      const response = await route.fetch();
      const body = await response.text();
      if (fail && body.includes("identitytoolkit")) return route.abort();
      return route.fulfill({ response, body });
    });
    await open(page, `${smsOffURL}/sign-in`);
    await expect(alert(page)).toHaveText(t.signIn.errors.unavailable);
    await expect(googleButton(page, t)).toBeDisabled();
    await expectFits(page, "the SDK did not load");

    fail = false;
    await button(page, t.error.retry).click();
    await expect(googleButton(page, t)).toBeEnabled();
    await expect(alert(page)).toHaveCount(0);
    await googleButton(page, t).click();
    await expect(page).toHaveURL(/\/welcome/);
    expect(await usersOf(stub)).toHaveLength(1);
  });

  test(`without JavaScript and with SMS off says to turn it on, in ${locale}`, async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false, baseURL: smsOffURL });
    await setLocale(context, smsOffURL, locale);
    const page = await context.newPage();
    await page.goto("/sign-in");
    await expect(page.getByRole("main").locator("noscript p")).toHaveText(t.signIn.needsJavaScript);
    await expect(googleButton(page, t)).toBeHidden();
    await context.close();
  });
}

test("with SMS on, a phone sign-in and a Google sign-in are separate accounts", async ({ page, stub }) => {
  await setLocale(page.context(), firebaseURL, "en");
  const phone = randomPhone();
  await open(page, `${firebaseURL}/sign-in`);
  await page.locator("#phone").fill(`0${phone.slice(4)}`);
  await button(page, en.signIn.sendCode).click();
  await page.locator("#code").fill(stub.code);
  await button(page, en.signIn.verify).click();
  await expect(page).toHaveURL(/\/welcome/);
  await page.context().clearCookies({ name: "session" });

  await open(page, `${firebaseURL}/sign-in`);
  await googleButton(page).click();
  await expect(page).toHaveURL(/\/welcome/);

  const rows = await query(
    'SELECT phone, email FROM "User" WHERE phone = $1 OR "googleId" = $2 ORDER BY phone',
    [phone, stub.account.sub],
  );
  expect(rows).toEqual([
    { phone, email: null },
    { phone: null, email: stub.account.email },
  ]);
});

test.describe("Google and SMS on one page", () => {
  test.use({ baseURL: firebaseURL });
  test.beforeEach(async ({ context, page }) => {
    await setLocale(context, firebaseURL, "en");
    await open(page);
  });

  test("an SMS that is asked for replaces an open Google window", async ({ page, stub }) => {
    stub.popup = "stay";
    const opened = page.waitForEvent("popup");
    await googleButton(page).click();
    const popup = await opened;
    await expect.poll(() => stub.popups.length).toBe(1);

    const phone = randomPhone();
    await page.locator("#phone").fill(`0${phone.slice(4)}`);
    await button(page, en.signIn.sendCode).click();
    await expect(page.locator("#code")).toBeVisible();
    await popup.evaluate(() => (window as unknown as { finishPopup(): void }).finishPopup());
    await expect.poll(() => stub.tokens.length).toBe(1);
    await page.waitForTimeout(1_000);

    await expect(page.locator("#code")).toBeVisible();
    await expect(alert(page)).toHaveCount(0);
    expect(await hasSession(page)).toBe(false);
    expect(await usersOf(stub)).toEqual([]);
  });

  test("while an SMS is being sent, the Google button waits", async ({ page, stub }) => {
    const release = stub.hold("send");
    await page.locator("#phone").fill(`0${randomPhone().slice(4)}`);
    await button(page, en.signIn.sendCode).click();
    await expect(googleButton(page)).toBeDisabled();
    release();
    await expect(page.locator("#code")).toBeVisible();
    await expect(googleButton(page)).toBeEnabled();
  });

  test("while Google's sign-in is being finished, the phone form waits", async ({ page, stub }) => {
    let release = () => {};
    const gate = new Promise<void>((done) => (release = done));
    await page.route("**/sign-in", async (route) => {
      if (route.request().headers()["next-action"]) await gate;
      return route.fallback();
    });
    await googleButton(page).click();
    await expect(button(page, en.signIn.sendCode)).toBeDisabled();
    await expect(googleButton(page)).toBeDisabled();
    release();
    await expect(page).toHaveURL(/\/welcome/);
    expect(await usersOf(stub)).toHaveLength(1);
  });
});
