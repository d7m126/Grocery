import { expect, test, type Browser, type Page } from "@playwright/test";

import { ar } from "../src/i18n/messages/ar";
import { en } from "../src/i18n/messages/en";
import {
  createSession,
  editName,
  lowContrastTexts,
  query,
  randomPhone,
  setCode,
  setLocale,
  signIn,
  type Locale,
} from "./helpers";

// Long names without spaces are the worst case for a narrow screen.
const people = {
  en: { m: en, a: "A".repeat(50), b: "Basim", foreign: /\p{Script=Arabic}/u, other: "العربية" },
  ar: { m: ar, a: "م".repeat(50), b: "باسم", foreign: /\p{Script=Latin}/u, other: "English" },
};

const local = (phone: string) => `0${phone.slice(4)}`;
const spaced = (phone: string) => new RegExp(phone.slice(4).split("").join(" ?"));

async function openUser(browser: Browser, baseURL: string, locale: Locale, name: string, js = true) {
  const context = await browser.newContext({ baseURL, javaScriptEnabled: js });
  await setLocale(context, baseURL, locale);
  const user = await signIn(context, baseURL, name);
  const page = await context.newPage();
  await page.setViewportSize({ width: 320, height: 640 });
  return { ...user, context, page };
}

const section = (page: Page, title: string) =>
  page.locator("section").filter({ has: page.getByRole("heading", { level: 2, name: title, exact: true }) });
const rows = (page: Page, title: string) => section(page, title).getByRole("listitem");
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const summary = (page: Page, name: string) => page.locator("summary").getByText(name, { exact: true });
const phoneField = (page: Page, locale: Locale) =>
  page.getByRole("textbox", { name: people[locale].m.signIn.phone, exact: true });

async function add(page: Page, locale: Locale, phone: string) {
  await phoneField(page, locale).fill(local(phone));
  await button(page, people[locale].m.contacts.addButton).click();
}

async function expectLayout(page: Page, locale: Locale) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
  expect(await lowContrastTexts(page)).toEqual([]);
  const visible = await page.locator("body").innerText();
  expect(visible.replace(people[locale].other, "")).not.toMatch(people[locale].foreign);
  const controls = page.locator("main :is(button, select, summary, a, input:not([type=hidden]))");
  for (const control of await controls.all()) {
    if (!(await control.isVisible())) continue;
    const box = (await control.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.width).toBeGreaterThanOrEqual(44);
  }
}

/** Opens a confirmation and agrees, by keyboard only. */
async function confirmByKeyboard(page: Page, locale: Locale, label: string, yes: string) {
  await summary(page, label).focus();
  await expect(button(page, yes)).toBeHidden();
  await page.keyboard.press("Enter");
  await expect(button(page, yes)).toBeVisible();
  await expectLayout(page, locale);
  await page.keyboard.press("Tab");
  await expect(button(page, yes)).toBeFocused();
  await page.keyboard.press("Enter");
}

for (const locale of ["en", "ar"] as const) {
  const { m } = people[locale];
  const t = m.contacts;
  const done = (page: Page) => page.getByRole("main").getByRole("status");
  const alert = (page: Page) => page.getByRole("main").getByRole("alert");

  test.describe(`contacts in ${locale}`, () => {
    test("two users add, accept, remove, block and unblock", async ({ browser, baseURL }) => {
      const a = await openUser(browser, baseURL!, locale, people[locale].a);
      const b = await openUser(browser, baseURL!, locale, people[locale].b);

      // Reached from Profile, whose tab stays active.
      await a.page.goto("/profile");
      await a.page.getByRole("main").getByRole("link", { name: m.contacts.title }).click();
      await expect(a.page).toHaveURL(`${baseURL}/contacts`);
      const current = a.page.getByRole("navigation").locator("[aria-current]");
      await expect(current).toHaveText(m.profile.title);
      for (const empty of [t.receivedEmpty, t.sentEmpty, t.listEmpty, t.blockedEmpty]) {
        await expect(a.page.getByText(empty)).toBeVisible();
      }
      await expect(phoneField(a.page, locale)).toHaveAttribute("dir", "ltr");
      await expectLayout(a.page, locale);

      // A landline.
      await phoneField(a.page, locale).fill("0112345678");
      await button(a.page, t.addButton).click();
      await expect(alert(a.page)).toHaveText(t.errors.invalidPhone);
      await expect(phoneField(a.page, locale)).toBeFocused();
      await expect(phoneField(a.page, locale)).toHaveAttribute("aria-invalid", "true");
      await expect(phoneField(a.page, locale)).toHaveAccessibleDescription(t.errors.invalidPhone);

      await add(a.page, locale, a.phone);
      await expect(alert(a.page)).toHaveText(t.errors.self);

      await add(a.page, locale, b.phone);
      await expect(done(a.page)).toHaveText(t.done.sent);
      await expect(done(a.page)).toBeFocused();
      await expect(phoneField(a.page, locale)).toHaveValue("");
      await expect(rows(a.page, t.sent)).toHaveCount(1);
      await expect(rows(a.page, t.sent)).toContainText(t.waiting);
      await expect(rows(a.page, t.sent).locator("bdi[dir=ltr]")).toHaveText(spaced(b.phone));
      await expect(rows(a.page, t.sent)).not.toContainText(people[locale].b);
      await add(a.page, locale, b.phone);
      await expect(alert(a.page)).toHaveText(t.errors.alreadySent);
      await expectLayout(a.page, locale);

      await b.page.goto("/contacts");
      await expect(rows(b.page, t.received).locator("bdi").first()).toHaveText(people[locale].a);
      await expect(rows(b.page, t.received).locator("bdi[dir=ltr]")).toHaveText(spaced(a.phone));
      await expectLayout(b.page, locale);
      await button(b.page, t.accept).click();
      await expect(done(b.page)).toHaveText(t.done.accepted);
      await expect(done(b.page)).toBeFocused();
      await expect(rows(b.page, t.list)).toContainText(people[locale].a);
      await expectLayout(b.page, locale);

      await a.page.reload();
      await expect(rows(a.page, t.list)).toContainText(people[locale].b);
      await expect(rows(a.page, t.sent)).toHaveCount(0);
      await add(a.page, locale, b.phone);
      await expect(alert(a.page)).toHaveText(t.errors.alreadyContact);

      await confirmByKeyboard(a.page, locale, t.remove, t.removeConfirm);
      await expect(done(a.page)).toHaveText(t.done.removed);
      await expect(done(a.page)).toBeFocused();
      await expect(rows(a.page, t.list)).toHaveCount(0);
      await b.page.reload();
      await expect(rows(b.page, t.list)).toHaveCount(0);

      await add(a.page, locale, b.phone);
      await expect(done(a.page)).toHaveText(t.done.sent);
      await b.page.reload();
      await add(b.page, locale, a.phone);
      await expect(done(b.page)).toHaveText(t.done.nowContacts);

      await confirmByKeyboard(b.page, locale, t.block, t.blockConfirm);
      await expect(done(b.page)).toHaveText(t.done.blocked);
      await expect(rows(b.page, t.blocked)).toContainText(people[locale].a);
      await expect(rows(b.page, t.list)).toHaveCount(0);
      await expectLayout(b.page, locale);
      await add(b.page, locale, a.phone);
      await expect(alert(b.page)).toHaveText(t.errors.blockedByYou);

      await a.page.reload();
      await expect(rows(a.page, t.list)).toHaveCount(0);
      await add(a.page, locale, b.phone);
      await expect(done(a.page)).toHaveText(t.done.sent);
      await b.page.reload();
      await expect(rows(b.page, t.received)).toHaveCount(0);

      await button(b.page, t.unblock).click();
      await expect(done(b.page)).toHaveText(t.done.unblocked);
      await expect(rows(b.page, t.blocked)).toHaveCount(0);
      await expect(rows(b.page, t.list)).toHaveCount(0);
      await expect(rows(b.page, t.received)).toHaveCount(0);

      await a.context.close();
      await b.context.close();
    });

    test("cancel, decline, block a sender, and a stale button", async ({ browser, baseURL }) => {
      const a = await openUser(browser, baseURL!, locale, people[locale].a);
      const b = await openUser(browser, baseURL!, locale, people[locale].b);
      await a.page.goto("/contacts");
      await add(a.page, locale, b.phone);
      await expect(done(a.page)).toHaveText(t.done.sent);
      await b.page.goto("/contacts");

      await button(a.page, t.cancel).click();
      await expect(done(a.page)).toHaveText(t.done.cancelled);
      await expect(rows(a.page, t.sent)).toHaveCount(0);
      // B still shows the request that is gone.
      await button(b.page, t.accept).click();
      await expect(alert(b.page)).toHaveText(t.errors.notFound);
      await expect(alert(b.page)).toBeFocused();
      await expect(rows(b.page, t.received)).toHaveCount(0);

      await add(a.page, locale, b.phone);
      await expect(done(a.page)).toHaveText(t.done.sent);
      await b.page.reload();
      await button(b.page, t.decline).click();
      await expect(done(b.page)).toHaveText(t.done.declined);
      await expect(rows(b.page, t.received)).toHaveCount(0);
      await a.page.reload();
      await expect(rows(a.page, t.sent)).toContainText(t.waiting);

      await button(a.page, t.cancel).click();
      await expect(done(a.page)).toHaveText(t.done.cancelled);
      await add(a.page, locale, b.phone);
      await expect(done(a.page)).toHaveText(t.done.sent);
      await b.page.reload();
      await confirmByKeyboard(b.page, locale, t.block, t.blockConfirm);
      await expect(done(b.page)).toHaveText(t.done.blocked);
      await expect(rows(b.page, t.received)).toHaveCount(0);
      await a.page.reload();
      await expect(rows(a.page, t.sent)).toContainText(t.waiting);

      await a.context.close();
      await b.context.close();
    });

    test("row actions leave the add form alone", async ({ browser, baseURL }) => {
      const a = await openUser(browser, baseURL!, locale, people[locale].a);
      const b = await openUser(browser, baseURL!, locale, people[locale].b);
      await b.page.goto("/contacts");
      await add(b.page, locale, a.phone);
      await expect(done(b.page)).toHaveText(t.done.sent);
      await a.page.goto("/contacts");
      await add(a.page, locale, randomPhone());
      await expect(done(a.page)).toHaveText(t.done.sent);

      const country = a.page.getByRole("combobox", { name: m.signIn.country, exact: true });
      const field = phoneField(a.page, locale);
      const expectForm = async (number: string) => {
        await expect(field).toHaveValue(number);
        await expect(country).toHaveValue("AE");
      };
      await country.selectOption("AE");
      await field.fill("050 12");

      await button(a.page, t.accept).click();
      await expect(done(a.page)).toHaveText(t.done.accepted);
      await expectForm("050 12");
      await button(a.page, t.cancel).click();
      await expect(done(a.page)).toHaveText(t.done.cancelled);
      await expectForm("050 12");

      // A failed add keeps the number, and so does a row action after it.
      await button(a.page, t.addButton).click();
      await expect(alert(a.page)).toHaveText(t.errors.invalidPhone);
      await expectForm("050 12");
      await confirmByKeyboard(a.page, locale, t.remove, t.removeConfirm);
      await expect(done(a.page)).toHaveText(t.done.removed);
      await expectForm("050 12");

      await field.fill(`050${2_000_000 + Math.floor(Math.random() * 7_999_999)}`);
      await button(a.page, t.addButton).click();
      await expect(done(a.page)).toHaveText(t.done.sent);
      await expectForm("");
      await expect(rows(a.page, t.sent)).toHaveCount(1);

      await a.context.close();
      await b.context.close();
    });

    test("the sender's page cannot tell the cases apart", async ({ browser, baseURL }) => {
      const results = [];
      for (const kind of ["noAccount", "account", "blocked", "declined"] as const) {
        const a = await openUser(browser, baseURL!, locale, people[locale].a);
        const hidden = "Hidden" + kind;
        const other = kind === "noAccount" ? null : await createSession(hidden);
        const phone = other?.phone ?? randomPhone();
        if (kind === "blocked") {
          await query('INSERT INTO "Block" ("blockerId", "blockedId") VALUES ($1, $2)', [other!.userId, a.userId]);
        }

        // Only the number and random IDs may differ.
        const snapshot = async () =>
          (await a.page.getByRole("main").innerHTML())
            .replace(new RegExp(phone.slice(4).split("").join(" ?"), "g"), "N")
            .replace(/\+966 ?N|\+966N|0N/g, "PHONE")
            .replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, "ID")
            .replace(/name="\$ACTION[^>]*>/g, ">");

        await a.page.goto("/contacts");
        await add(a.page, locale, phone);
        await expect(done(a.page)).toHaveText(t.done.sent);
        const sent = await snapshot();
        if (kind === "declined") {
          await query('UPDATE "ContactRequest" SET "hiddenAt" = now() WHERE "senderId" = $1', [a.userId]);
        }
        await a.page.reload();
        await expect(rows(a.page, t.sent)).toHaveCount(1);
        const reloaded = await snapshot();
        await add(a.page, locale, phone);
        await expect(alert(a.page)).toHaveText(t.errors.alreadySent);
        const repeated = await snapshot();
        // The whole document, including the data sent for hydration.
        const html = await (await a.context.request.get("/contacts")).text();
        expect(html).not.toContain(hidden);
        if (other) expect(html).not.toContain(other.userId);
        results.push({ sent, reloaded, repeated });
        await a.context.close();
      }

      for (const result of results) expect(result).toEqual(results[0]);
    });

    test("a request waits for a number until it signs up", async ({ browser, page, context, baseURL }) => {
      const a = await openUser(browser, baseURL!, locale, people[locale].a);
      const phone = randomPhone();
      await a.page.goto("/contacts");
      await add(a.page, locale, phone);
      await expect(done(a.page)).toHaveText(t.done.sent);

      await setLocale(context, baseURL!, locale);
      await page.goto("/contacts");
      await phoneField(page, locale).fill(local(phone));
      await button(page, m.signIn.sendCode).click();
      await expect(page.getByRole("textbox", { name: m.signIn.code, exact: true })).toBeVisible();
      await setCode(phone, "424242");
      await page.getByRole("textbox", { name: m.signIn.code, exact: true }).fill("424242");
      await button(page, m.signIn.verify).click();
      await expect(page).toHaveURL(`${baseURL}/welcome?next=%2Fcontacts`);
      await page.getByRole("textbox", { name: m.name.label }).fill(people[locale].b);
      await button(page, m.name.continue).click();

      await expect(page).toHaveURL(`${baseURL}/contacts`);
      await expect(rows(page, t.received)).toContainText(people[locale].a);
      await a.context.close();
    });

    test("asks for a name before every app page, and lets it be edited", async ({ page, context, baseURL }) => {
      await setLocale(context, baseURL!, locale);
      const { userId } = await signIn(context, baseURL!, null);
      await page.setViewportSize({ width: 320, height: 640 });
      for (const path of ["/inbox", "/household", "/profile", "/contacts"]) {
        await page.goto(path);
        await expect(page).toHaveURL(`${baseURL}/welcome?next=${encodeURIComponent(path)}`);
      }
      await page.goto("/");
      await expect(page).toHaveURL(`${baseURL}/welcome`);
      await expect(page.getByRole("navigation")).toHaveCount(0);
      await expectLayout(page, locale);

      await page.goto("/welcome?next=%2F%2Fevil.com");
      const field = page.getByRole("textbox", { name: m.name.label });
      await field.fill("   ");
      await button(page, m.name.continue).click();
      await expect(page.getByRole("main").getByRole("alert")).toHaveText(m.name.errors.required);
      await expect(field).toBeFocused();
      await expect(field).toHaveAttribute("aria-invalid", "true");
      await expect(field).toHaveAccessibleDescription(m.name.errors.required);
      await field.fill("x".repeat(51));
      await button(page, m.name.continue).click();
      await expect(page.getByRole("main").getByRole("alert")).toHaveText(m.name.errors.tooLong);
      await field.fill(`  ${people[locale].a}  `);
      await button(page, m.name.continue).click();
      await expect(page).toHaveURL(`${baseURL}/`);
      await expect(page.getByRole("navigation")).toBeVisible();

      await page.goto("/welcome?next=%2Finbox");
      await expect(page).toHaveURL(`${baseURL}/inbox`);

      await page.goto("/profile");
      const edit = button(page, m.profile.edit);
      await edit.click();
      await expect(field).toHaveValue(people[locale].a);
      await expectLayout(page, locale);
      // A name that is refused keeps the sheet open, with the field in focus.
      await field.fill("   ");
      await button(page, m.name.save).click();
      await expect(page.getByRole("dialog").getByRole("alert")).toHaveText(m.name.errors.required);
      await expect(field).toBeFocused();
      await button(page, m.cancel).click();
      await editName(page, locale, people[locale].b);
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(page.getByRole("main").getByRole("status")).toHaveText(m.name.saved);
      await expect(edit).toBeFocused();
      await expect(page.getByRole("main").getByText(people[locale].b)).toBeVisible();
      // Opened again, the sheet has the saved name.
      await edit.click();
      await expect(field).toHaveValue(people[locale].b);
      expect(await query('SELECT name FROM "User" WHERE id = $1', [userId])).toEqual([
        { name: people[locale].b },
      ]);
    });

    test("works without JavaScript", async ({ browser, baseURL }) => {
      const a = await openUser(browser, baseURL!, locale, people[locale].a, false);
      const b = await openUser(browser, baseURL!, locale, people[locale].b, false);
      await query('UPDATE "User" SET name = NULL WHERE id = $1', [a.userId]);

      await a.page.goto("/contacts");
      await expect(a.page).toHaveURL(`${baseURL}/welcome?next=%2Fcontacts`);
      await a.page.getByRole("textbox", { name: m.name.label }).fill(people[locale].a);
      await button(a.page, m.name.continue).click();
      await expect(a.page).toHaveURL(`${baseURL}/contacts`);

      await add(a.page, locale, a.phone);
      await expect(alert(a.page)).toHaveText(t.errors.self);
      await expect(phoneField(a.page, locale)).toHaveValue(local(a.phone));
      await add(a.page, locale, b.phone);
      await expect(done(a.page)).toHaveText(t.done.sent);

      await b.page.goto("/contacts");
      await button(b.page, t.accept).click();
      await expect(done(b.page)).toHaveText(t.done.accepted);
      await confirmByKeyboard(b.page, locale, t.remove, t.removeConfirm);
      await expect(done(b.page)).toHaveText(t.done.removed);

      await b.page.goto("/profile");
      await editName(b.page, locale, people[locale].b + " 2", false);
      await expect(b.page.getByRole("main").getByRole("status").filter({ hasText: m.name.saved })).toBeVisible();

      await a.context.close();
      await b.context.close();
    });
  });
}
