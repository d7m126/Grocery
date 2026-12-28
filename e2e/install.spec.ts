import { expect, test, type Page, type Route } from "@playwright/test";

import { ar } from "../src/i18n/messages/ar";
import { en } from "../src/i18n/messages/en";
import { setLocale, signIn } from "./helpers";

// The manifest, the icons and the offer to add the app to the home screen.

const m = { en, ar };

/** Width and height from the header of a PNG. */
function pngSize(body: Buffer) {
  expect(body.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  return [body.readUInt32BE(16), body.readUInt32BE(20)];
}

for (const locale of ["en", "ar"] as const) {
  test(`the manifest and its icons are served without a session, in ${locale}`, async ({ request }) => {
    const response = await request.get(`/manifest?lang=${locale}`, { maxRedirects: 0 });
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toBe("application/manifest+json");
    const manifest = await response.json();
    expect(manifest).toMatchObject({
      id: "/", start_url: "/", scope: "/", display: "standalone", lang: locale,
      dir: locale === "ar" ? "rtl" : "ltr",
      name: m[locale].appName, short_name: m[locale].appName, description: m[locale].description,
      theme_color: "#ffffff", background_color: "#f4f7f5",
    });
    const sizes = [];
    for (const icon of manifest.icons) {
      const file = await request.get(icon.src, { maxRedirects: 0 });
      expect(file.status(), icon.src).toBe(200);
      expect(file.headers()["content-type"]).toBe(icon.type);
      const [width, height] = pngSize(await file.body());
      expect(`${width}x${height}`, icon.src).toBe(icon.sizes);
      sizes.push(`${icon.sizes} ${icon.purpose}`);
    }
    expect(sizes).toEqual(["192x192 any", "512x512 any", "512x512 maskable"]);
  });

  test(`the page links its manifest and icons, and the browser accepts them, in ${locale}`, async ({ page, context, baseURL }) => {
    await setLocale(context, baseURL!, locale);
    await page.goto("/sign-in", { waitUntil: "networkidle" });
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", `/manifest?lang=${locale}`);
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", "#ffffff");
    await expect(page.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute("content", m[locale].appName);

    const icons = await page.locator('link[rel="icon"], link[rel="apple-touch-icon"]').evaluateAll((links) =>
      links.map((link) => ({ rel: link.getAttribute("rel")!, href: link.getAttribute("href")! })));
    expect(icons.map((icon) => icon.href.split("?")[0]).sort()).toEqual(["/apple-icon.png", "/favicon.ico", "/icon.svg"]);
    for (const { href } of icons) {
      const file = await page.request.get(href, { maxRedirects: 0 });
      expect(file.status(), href).toBe(200);
      const body = await file.body();
      const type = file.headers()["content-type"];
      if (href.startsWith("/apple")) {
        expect(type).toBe("image/png");
        expect(pngSize(body)).toEqual([180, 180]);
      } else if (href.startsWith("/icon.svg")) {
        expect(type).toContain("image/svg+xml");
        expect(body.toString()).toContain("<svg");
      } else {
        expect(type).toContain("image/");
        expect(body.subarray(0, 4).toString("hex")).toBe("00000100");
      }
    }

    const session = await context.newCDPSession(page);
    const parsed = await session.send("Page.getAppManifest");
    expect(parsed.url).toBe(`${baseURL}/manifest?lang=${locale}`);
    expect(parsed.errors).toEqual([]);
  });
}

test("an unknown or missing manifest language gives the default", async ({ request }) => {
  const fallback = await (await request.get("/manifest?lang=xx")).json();
  expect(await (await request.get("/manifest")).json()).toEqual(fallback);
  expect(["en", "ar"]).toContain(fallback.lang);
});

/** The row in Profile with its sheet. */
const section = (page: Page, locale: "en" | "ar") =>
  page.locator("main section").filter({ hasText: m[locale].install.title });
const row = (page: Page, locale: "en" | "ar") =>
  section(page, locale).getByRole("button", { name: m[locale].install.title });
const sheet = (page: Page, locale: "en" | "ar") =>
  page.getByRole("dialog", { name: m[locale].install.title, exact: true });

/** As the browser does when it could install the app. */
const offer = (page: Page) =>
  page.evaluate(() => {
    const event = new Event("beforeinstallprompt", { cancelable: true });
    const state = window as unknown as { prompted: number };
    state.prompted = 0;
    Object.assign(event, { prompt: async () => void state.prompted++ });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
const prompted = (page: Page) => page.evaluate(() => (window as unknown as { prompted: number }).prompted);

for (const locale of ["en", "ar"] as const) {
  const t = m[locale].install;

  test(`profile explains how to install, or offers the browser's prompt, in ${locale}`, async ({ page, context, baseURL }) => {
    await setLocale(context, baseURL!, locale);
    await signIn(context, baseURL!);
    await page.goto("/", { waitUntil: "networkidle" });
    // Offered on another page, and kept until Profile is opened.
    expect(await offer(page)).toBe(true);
    await page.getByRole("navigation").locator('a[href="/profile"]').click();

    const card = section(page, locale);
    await expect(sheet(page, locale)).toHaveCount(0);
    await row(page, locale).click();
    const dialog = sheet(page, locale);
    const install = dialog.getByRole("button", { name: t.button, exact: true });
    await expect(dialog).toContainText(t.text);
    await expect(dialog).not.toContainText(t.iphone);
    expect((await install.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    // Cancel leaves the offer, and the focus returns to the row.
    await dialog.getByRole("button", { name: m[locale].cancel, exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(row(page, locale)).toBeFocused();
    expect(await prompted(page)).toBe(0);
    await row(page, locale).click();
    await install.click();
    expect(await prompted(page)).toBe(1);
    // It works only once: back to the instructions.
    await expect(install).toHaveCount(0);
    await expect(dialog).toContainText(t.iphone);
    await expect(dialog).toContainText(t.android);
    await dialog.getByRole("button", { name: m[locale].ok, exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(row(page, locale)).toBeFocused();
    // And closed by Escape. Chromium reports the closing with the next frame,
    // which has to pass before the sheet is opened again.
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    await row(page, locale).press("Enter");
    await expect(dialog).toContainText(t.androidName);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(row(page, locale)).toBeFocused();

    await page.evaluate(() => window.dispatchEvent(new Event("appinstalled")));
    await expect(card).toHaveCount(0);
  });

  test(`the instructions are there without JavaScript, in ${locale}`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, javaScriptEnabled: false });
    await setLocale(context, baseURL!, locale);
    await signIn(context, baseURL!);
    const page = await context.newPage();
    await page.goto("/profile");
    await expect(section(page, locale)).toContainText(t.iphone);
    await expect(section(page, locale)).toContainText(t.android);
    await expect(section(page, locale)).toBeVisible();
    await expect(section(page, locale).getByText(t.iphone)).toBeVisible();
    // Nothing that would need JavaScript.
    await expect(section(page, locale).getByRole("button")).toHaveCount(0);

    // Opened from the home screen, the style sheet alone hides it. Chromium
    // cannot be made to report that mode, so the shipped rule is read.
    const hides = await section(page, locale).evaluate((card) =>
      [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules]).some(
        (rule) =>
          rule instanceof CSSMediaRule &&
          /display-mode:\s*standalone/.test(rule.conditionText) &&
          [...rule.cssRules].some(
            (inner) => inner instanceof CSSStyleRule && card.matches(inner.selectorText) && inner.style.display === "none",
          ),
      ));
    expect(hides).toBe(true);
    await context.close();
  });
}

for (const how of ["display-mode", "navigator.standalone"]) {
  test(`nothing is offered when opened from the home screen (${how})`, async ({ page, context, baseURL }) => {
    await setLocale(context, baseURL!, "en");
    await signIn(context, baseURL!);
    await page.addInitScript((how) => {
      if (how === "navigator.standalone") {
        Object.defineProperty(Navigator.prototype, "standalone", { configurable: true, get: () => true });
        return;
      }
      const real = window.matchMedia.bind(window);
      window.matchMedia = (query) => {
        const list = real(query);
        if (query === "(display-mode: standalone)") Object.defineProperty(list, "matches", { get: () => true });
        return list;
      };
    }, how);
    await page.goto("/profile", { waitUntil: "networkidle" });
    await expect(page.getByRole("button", { name: en.profile.signOut })).toBeVisible();
    await expect(section(page, "en")).toHaveCount(0);
  });
}

test("a prompt offered before the page is interactive still gives the button, and the focus is kept", async ({ page, context, baseURL }) => {
  await setLocale(context, baseURL!, "en");
  await signIn(context, baseURL!);
  const scripts: Route[] = [];
  let slow = true;
  await page.route("**/_next/static/**/*.js", (route) => (slow ? void scripts.push(route) : route.continue()));
  await page.goto("/profile", { waitUntil: "commit" });
  const card = section(page, "en");
  await expect(row(page, "en")).toBeVisible();
  expect(await offer(page)).toBe(true);
  // Not yet: React has not run.
  const install = sheet(page, "en").getByRole("button", { name: en.install.button, exact: true });
  await expect(install).toHaveCount(0);
  slow = false;
  for (const route of scripts) await route.continue();
  await page.waitForLoadState("networkidle");

  await row(page, "en").press("Enter");
  await install.press("Enter");
  expect(await prompted(page)).toBe(1);
  // The button is gone; the focus stays in the sheet.
  await expect(sheet(page, "en").locator('[tabindex="-1"]')).toBeFocused();
  await page.evaluate(() => window.dispatchEvent(new Event("appinstalled")));
  await expect(card).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
});
