import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import {
  lowContrastTexts,
  query,
  randomPhone,
  setCode,
  setLocale,
  signIn,
  tokenHash,
  type Locale,
  switchLanguage,
} from "./helpers";

const texts = {
  en: {
    title: "Sign in",
    country: "Country code",
    phone: "Mobile number",
    send: "Send code",
    code: "Code",
    verify: "Sign in",
    resend: "Send a new code",
    change: "Change number",
    signOut: "Sign out",
    welcome: "What is your name?",
    name: "Your name",
    continue: "Continue",
    myName: "Sara",
    inbox: "History",
    profile: "Profile",
    invalidPhone: "Enter a valid mobile number.",
    invalidCode: "The code is 6 digits.",
    wrongCode: "That code is not right. Check it and try again.",
    sent: "We sent a 6-digit code to",
    cooldown: "Please wait a moment before asking for another code.",
    other: "العربية",
    foreign: /\p{Script=Arabic}/u,
  },
  ar: {
    title: "تسجيل الدخول",
    country: "رمز الدولة",
    phone: "رقم الجوال",
    send: "أرسل الرمز",
    code: "الرمز",
    verify: "دخول",
    resend: "أرسل رمزًا جديدًا",
    change: "تغيير الرقم",
    signOut: "تسجيل الخروج",
    welcome: "ما اسمك؟",
    name: "اسمك",
    continue: "متابعة",
    myName: "سارة",
    inbox: "السجل",
    profile: "حسابي",
    invalidPhone: "أدخل رقم جوال صحيحًا.",
    invalidCode: "الرمز مكون من ٦ أرقام.",
    wrongCode: "الرمز غير صحيح. تأكد منه وحاول مرة أخرى.",
    sent: "أرسلنا رمزًا من ٦ أرقام إلى",
    cooldown: "انتظر قليلًا قبل طلب رمز آخر.",
    other: "English",
    foreign: /\p{Script=Latin}/u,
  },
};

const arabic = (digits: string) => digits.replace(/\d/g, (d) => "٠١٢٣٤٥٦٧٨٩"[Number(d)]);
const local = (phone: string) => `0${phone.slice(4)}`;

// getByLabel would also match other elements that contain the same words.
const field = (page: Page, label: string) => page.getByRole("textbox", { name: label, exact: true });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
// Next.js has an empty alert of its own for announcing page changes.
const alert = (page: Page) => page.getByRole("main").getByRole("alert");

const sessionCookie = async (context: BrowserContext) =>
  (await context.cookies()).find((cookie) => cookie.name === "session");

async function expectNoProblems(page: Page, locale: Locale) {
  const text = texts[locale];
  expect(await lowContrastTexts(page)).toEqual([]);
  const visible = await page.locator("body").innerText();
  expect(visible.replace(text.other, "")).not.toMatch(text.foreign);
  await page.setViewportSize({ width: 320, height: 568 });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  for (const control of await page.locator("button, select, input:not([type=hidden])").all()) {
    expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
}

async function sendCode(page: Page, locale: Locale, phone: string) {
  await field(page, texts[locale].phone).fill(local(phone));
  await button(page, texts[locale].send).click();
  await expect(field(page, texts[locale].code)).toBeVisible();
}

async function enterCode(page: Page, locale: Locale, code: string) {
  await field(page, texts[locale].code).fill(code);
  await button(page, texts[locale].verify).click();
}

/** New numbers are asked for a name before the page they wanted. */
async function giveName(page: Page, locale: Locale) {
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(texts[locale].welcome);
  await expect(page.getByRole("navigation")).toHaveCount(0);
  await field(page, texts[locale].name).fill(texts[locale].myName);
  await button(page, texts[locale].continue).click();
}

for (const locale of ["en", "ar"] as const) {
  const text = texts[locale];

  test.describe(`sign-in in ${locale}`, () => {
    test.beforeEach(async ({ context, baseURL }) => {
      await setLocale(context, baseURL!, locale);
    });

    test("signs in, returns to the wanted page and signs out", async ({
      page,
      context,
      baseURL,
    }) => {
      const phone = randomPhone();

      await page.goto("/inbox");

      await expect(page).toHaveURL(`${baseURL}/sign-in?next=%2Finbox`);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(text.title);
      await expect(page.getByRole("navigation")).toHaveCount(0);
      await expect(button(page, text.other)).toBeVisible();
      await expect(page.locator("h1")).toHaveCount(1);
      await expect(page.getByRole("combobox", { name: text.country })).toHaveValue("SA");
      const phoneField = field(page, text.phone);
      await expect(phoneField).toHaveAttribute("dir", "ltr");
      await expect(phoneField).toHaveAttribute("type", "tel");
      await expect(phoneField).toHaveAttribute("autocomplete", "tel-national");
      await expectNoProblems(page, locale);

      // A landline.
      await phoneField.fill("0112345678");
      await button(page, text.send).click();
      await expect(alert(page)).toHaveText(text.invalidPhone);
      await expect(phoneField).toHaveAttribute("aria-invalid", "true");
      await expect(phoneField).toHaveAccessibleDescription(text.invalidPhone);
      await expect(phoneField).toBeFocused();
      await expect(phoneField).toHaveValue("0112345678");
      await expectNoProblems(page, locale);

      await phoneField.fill(arabic(local(phone)));
      await button(page, text.send).click();

      const codeField = field(page, text.code);
      await expect(codeField).toBeFocused();
      await expect(codeField).toHaveAttribute("dir", "ltr");
      await expect(codeField).toHaveAttribute("inputmode", "numeric");
      await expect(codeField).toHaveAttribute("autocomplete", "one-time-code");
      await expect(page.getByRole("status")).toContainText(phone);
      await setCode(phone, "424242");
      await expectNoProblems(page, locale);

      await enterCode(page, locale, "123");
      await expect(alert(page)).toHaveText(text.invalidCode);
      await enterCode(page, locale, "000000");
      await expect(alert(page)).toHaveText(text.wrongCode);
      await expect(codeField).toHaveAttribute("aria-invalid", "true");
      await expect(codeField).toHaveAccessibleDescription(text.wrongCode);
      await expectNoProblems(page, locale);

      await enterCode(page, locale, arabic("424242"));

      await expect(page).toHaveURL(`${baseURL}/welcome?next=%2Finbox`);
      await expectNoProblems(page, locale);
      await giveName(page, locale);
      await expect(page).toHaveURL(`${baseURL}/inbox`);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(text.inbox);
      await expect(page.getByRole("navigation")).toBeVisible();
      const cookie = (await sessionCookie(context))!;
      expect(cookie).toMatchObject({ path: "/", httpOnly: true, secure: true, sameSite: "Lax" });
      const days = (cookie.expires - Date.now() / 1000) / 86_400;
      expect(days).toBeGreaterThan(29.9);
      expect(days).toBeLessThanOrEqual(30.01);
      const sessions = () =>
        query<{ tokenHash: string }>(
          `SELECT s."tokenHash" FROM "Session" s JOIN "User" u ON u.id = s."userId"
           WHERE u.phone = $1`,
          [phone],
        );
      expect(await sessions()).toEqual([{ tokenHash: tokenHash(cookie.value) }]);

      await page.getByRole("navigation").getByRole("link", { name: text.profile }).click();
      await expect(page.getByRole("main").locator("bdi[dir=ltr]")).toContainText("+966");
      // Signed in, a page has its own header only.
      await expect(page.getByRole("banner")).toHaveCount(0);
      await button(page, text.signOut).click();

      await expect(page).toHaveURL(`${baseURL}/sign-in`);
      await expect(field(page, text.phone)).toBeVisible();
      await expect(page.getByRole("navigation")).toHaveCount(0);
      expect(await sessionCookie(context)).toBeUndefined();
      expect(await sessions()).toEqual([]);
      // The old token is worth nothing now.
      await context.addCookies([{ name: "session", value: cookie.value, url: baseURL! }]);
      await page.goto("/profile");
      await expect(page).toHaveURL(`${baseURL}/sign-in?next=%2Fprofile`);
    });

    test("can change the number, and resend after a wait", async ({ page }) => {
      const phone = randomPhone();
      await page.clock.install();
      await page.goto("/sign-in");
      await sendCode(page, locale, phone);
      await setCode(phone, "111111");
      await expect(button(page, text.resend)).toBeDisabled();
      await expect(button(page, text.resend)).toHaveAccessibleDescription(/[01]:\d\d/);

      await button(page, text.change).click();
      await expect(field(page, text.phone)).toHaveValue(phone);

      // Too soon for another code, but the one that was sent can be entered.
      await button(page, text.send).click();
      await expect(alert(page)).toHaveText(text.cooldown);
      await expect(field(page, text.code)).toBeVisible();
      await expect(button(page, text.resend)).toBeDisabled();

      await query(
        `UPDATE "SignInCode" SET "createdAt" = "createdAt" - interval '61 seconds'
         WHERE phone = $1`,
        [phone],
      );
      await page.clock.fastForward("01:01");
      await expect(button(page, text.resend)).toBeEnabled();
      await expect(alert(page)).toHaveCount(0);
      await button(page, text.resend).click();
      // Says "sent" only once the answer is back; disabled is also true before.
      await expect(page.getByRole("status")).toContainText(text.sent);
      await expect(button(page, text.resend)).toBeDisabled();
      await setCode(phone, "222222");

      await enterCode(page, locale, "111111");
      await expect(alert(page)).toHaveText(text.wrongCode);
      await enterCode(page, locale, "222222");
      await giveName(page, locale);
      await expect(page.getByRole("navigation")).toBeVisible();
    });

    test("sends signed-in users away from the sign-in page", async ({
      page,
      context,
      baseURL,
    }) => {
      await signIn(context, baseURL!);

      for (const path of ["/sign-in", "/sign-in?next=%2F%2Fevil.com"]) {
        await page.goto(path);

        await expect(page).toHaveURL(`${baseURL}/`);
      }
    });

    test("treats an expired or made-up session as signed out", async ({
      page,
      context,
      baseURL,
    }) => {
      const { userId } = await signIn(context, baseURL!);
      await query(
        `UPDATE "Session" SET "expiresAt" = now() - interval '1 second' WHERE "userId" = $1`,
        [userId],
      );

      for (const value of [undefined, "made-up"]) {
        if (value) await context.addCookies([{ name: "session", value, url: baseURL! }]);
        await page.goto("/household");

        await expect(page).toHaveURL(`${baseURL}/sign-in?next=%2Fhousehold`);
        await expect(page.getByRole("navigation")).toHaveCount(0);
      }
    });
  });
}

test.describe("visitors", () => {
  test.beforeEach(async ({ context, baseURL }) => {
    await setLocale(context, baseURL!, "en");
  });

  for (const [path, target] of [
    ["/", "/sign-in"],
    ["/inbox", "/sign-in?next=%2Finbox"],
    ["/household", "/sign-in?next=%2Fhousehold"],
    ["/profile", "/sign-in?next=%2Fprofile"],
  ]) {
    test(`are sent from ${path} to sign in, and can change the language`, async ({
      page,
      baseURL,
    }) => {
      await page.goto(path);
      await expect(page).toHaveURL(`${baseURL}${target}`);

      await switchLanguage(page, "ar");

      await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(texts.ar.title);
      await expect(page).toHaveURL(`${baseURL}${target}`);
    });
  }

  // "//" reads as another site's address, but cannot be parsed as one.
  for (const next of ["//", "//evil.com", "/\\evil.com", "%2F%2Fevil.com", "https://evil.com", "/\t/evil.com"]) {
    test(`stay on this site after signing in with next=${JSON.stringify(next)}`, async ({
      page,
      baseURL,
    }) => {
      const phone = randomPhone();
      const response = await page.goto(`/sign-in?next=${encodeURIComponent(next)}`);
      expect(response?.status()).toBe(200);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(texts.en.title);
      await sendCode(page, "en", phone);
      await setCode(phone, "424242");

      await enterCode(page, "en", "424242");

      await expect(page).toHaveURL(`${baseURL}/welcome`);
      await giveName(page, "en");
      await expect(page.getByRole("navigation")).toBeVisible();
      await expect(page).toHaveURL(`${baseURL}/`);
    });
  }

  test("can read the health check and the 404 page", async ({ page, request }) => {
    const health = await request.get("/api/health", { maxRedirects: 0 });
    expect(health.status()).toBe(200);

    const response = await page.goto("/no-such-page");

    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Page not found");
    await expect(button(page, "العربية")).toBeVisible();
    await expect(page.getByRole("navigation")).toHaveCount(0);
  });
});
