import { expect, test, type Browser, type Locator, type Page, type Route } from "@playwright/test";

import { ar } from "../src/i18n/messages/ar";
import { en } from "../src/i18n/messages/en";
import {
  addField,
  addItem,
  createList,
  createSession,
  fillItem,
  isClippedAway,
  itemRows,
  lowContrastTexts,
  openFromProfile,
  openListOptions,
  query,
  removeItem,
  renameList,
  saveItem,
  setCode,
  setLocale,
  sheet,
  tapScrolled,
  signIn,
  toTabs,
  type Locale,
} from "./helpers";

// Long texts without spaces are the worst case for a narrow screen.
const data = {
  en: {
    m: en, foreign: /\p{Script=Arabic}/u, other: "العربية",
    list: "A".repeat(60), item: "B".repeat(80), note: "C".repeat(200),
    second: "Eggs", third: "Bread", renamed: "Friday shop",
    quantity: "1.5", amount: "1.5 litres", shownQuantity: "1.5",
    counts: ["No items", "1 item", "2 items", "3 items"],
  },
  ar: {
    m: ar, foreign: /\p{Script=Latin}/u, other: "English",
    list: "م".repeat(60), item: "ح".repeat(80), note: "ن".repeat(200),
    second: "بيض", third: "خبز", renamed: "مشتريات الجمعة",
    quantity: "١٫٥", amount: "١٫٥ لتر", shownQuantity: "١٫٥",
    counts: ["لا توجد أغراض", "غرض واحد", "غرضان", "٣ أغراض"],
  },
};

async function openUser(browser: Browser, baseURL: string, locale: Locale, js = true) {
  const context = await browser.newContext({ baseURL, javaScriptEnabled: js });
  await setLocale(context, baseURL, locale);
  const user = await signIn(context, baseURL);
  const page = await context.newPage();
  await page.setViewportSize({ width: 320, height: 640 });
  return { ...user, context, page };
}

const button = (scope: Page | Locator, name: string) => scope.getByRole("button", { name, exact: true });
const field = (scope: Page | Locator, name: string) => scope.getByLabel(name, { exact: true });
const main = (page: Page) => page.getByRole("main");
const addForm = (page: Page) => page.locator("form").filter({ has: page.locator('input[value="add"]') });
const items = (page: Page) => main(page).getByRole("listitem");
const names = (page: Page) => items(page).locator("button > span > bdi");
const alert = (page: Page) => main(page).getByRole("alert");
const status = (page: Page) => main(page).getByRole("status");
const heading = (page: Page) => page.getByRole("heading", { level: 1 });
const options = (page: Page, locale: Locale) => button(main(page), data[locale].m.lists.listOptions);

/** Keeps every server action request waiting; returns them one by one. */
async function holdActions(page: Page) {
  const held: Route[] = [];
  await page.route("**/*", (route) =>
    route.request().headers()["next-action"] ? void held.push(route) : route.continue(),
  );
  return async () => {
    await expect.poll(() => held.length).toBeGreaterThan(0);
    return held.shift()!;
  };
}

/** The server does the work, but its answer never arrives. */
async function loseAnswer(route: Route) {
  await route.fetch();
  await route.abort();
}

async function expectLayout(page: Page, locale: Locale) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
  expect(await lowContrastTexts(page)).toEqual([]);
  const visible = await page.locator("body").innerText();
  expect(visible.replace(data[locale].other, "")).not.toMatch(data[locale].foreign);
  const controls = page.locator("main :is(button, select, summary, a, input:not([type=hidden]))");
  for (const control of await controls.all()) {
    if (!(await control.isVisible()) || (await isClippedAway(control))) continue;
    const box = (await control.boundingBox())!;
    const html = await control.evaluate((element) => element.outerHTML);
    expect(box.height, html).toBeGreaterThanOrEqual(44);
    expect(box.width, html).toBeGreaterThanOrEqual(44);
  }
}

for (const locale of ["en", "ar"] as const) {
  const d = data[locale];
  const t = d.m.lists;

  test.describe(`lists in ${locale}`, () => {
    test("create, add, edit, remove, rename and delete at 320px", async ({ browser, baseURL }) => {
      const { context, page } = await openUser(browser, baseURL!, locale);
      await page.goto("/");
      await expect(page.getByRole("heading", { level: 2 })).toHaveText(t.emptyTitle);
      await expectLayout(page, locale);
      await main(page).getByRole("link", { name: t.makeList }).click();
      await expect(page).toHaveURL(`${baseURL}/lists/new`);
      await expectLayout(page, locale);

      // A blank name stays on the page, with the field in focus.
      const newName = page.getByLabel(t.newName, { exact: true });
      await newName.fill("   ");
      await button(page, t.create).click();
      await expect(alert(page)).toHaveText(t.errors.listNameRequired);
      await expect(newName).toBeFocused();
      await expect(newName).toHaveAttribute("aria-invalid", "true");
      await expect(newName).toHaveAccessibleDescription(t.errors.listNameRequired);

      await createList(page, locale, d.list);
      await expect(page).toHaveTitle(`${d.list} | ${d.m.appName}`);
      // The bar with the add field takes the place of the tabs; the arrow leads to Lists.
      await expect(page.getByRole("navigation")).toBeHidden();
      await expect(main(page).getByRole("link", { name: d.m.back, exact: true })).toHaveAttribute("href", "/");
      await expect(main(page).getByText(t.noItems)).toBeVisible();
      await expect(main(page).getByRole("link", { name: t.send, exact: true })).toHaveCount(0);
      await expect(main(page).getByText(t.tapToEdit)).toHaveCount(0);
      const input = addField(page);
      await expect(input).toHaveAccessibleName(t.addItem);
      await expect(input).toHaveAttribute("placeholder", `${t.addItem}…`);
      // The name only.
      for (const name of [t.quantity, t.unit, t.note]) await expect(field(addForm(page), name)).toHaveCount(0);
      await expectLayout(page, locale);

      // A blank name is refused, at the field.
      await input.fill("   ");
      await input.press("Enter");
      await expect(alert(page)).toHaveText(t.errors.itemNameRequired);
      await expect(input).toHaveAttribute("aria-invalid", "true");
      await expect(input).toHaveAccessibleDescription(t.errors.itemNameRequired);
      await expect(input).toBeFocused();

      await input.fill(d.item);
      await button(addForm(page), t.add).click();
      await expect(status(page)).toHaveText(t.done.added);
      await expect(input).toHaveValue("");
      await expect(input).toBeFocused();
      await expect(alert(page)).toHaveCount(0);
      await expect(main(page).getByRole("link", { name: t.send, exact: true })).toBeVisible();
      await expect(main(page).getByText(t.tapToEdit)).toBeVisible();

      // The whole row opens the sheet; the other fields are there.
      const row = itemRows(page).first();
      await row.click();
      const dialog = page.getByRole("dialog", { name: t.editItem, exact: true });
      await expect(dialog).toBeVisible();
      expect(await dialog.evaluate((node) => node.matches(":modal"))).toBe(true);
      await fillItem(page, locale, { quantity: d.quantity, unit: "litre", note: d.note });
      await expectLayout(page, locale);
      await field(dialog, t.note).press("Enter");
      await expect(sheet(page)).toHaveCount(0);
      await expect(status(page)).toHaveText(t.done.saved);
      await expect(row).toBeFocused();
      await expect(row).toContainText(`${d.amount} · ${d.note}`);

      // By keyboard only, one after the other; the new ones are at the end.
      await input.focus();
      await page.keyboard.type(d.second);
      await page.keyboard.press("Enter");
      await expect(items(page)).toHaveCount(2);
      await expect(input).toHaveValue("");
      await expect(input).toBeFocused();
      await page.keyboard.type(d.third);
      await page.keyboard.press("Enter");
      await expect(names(page)).toHaveText([d.item, d.second, d.third]);
      await expectLayout(page, locale);

      // Filled with the saved values.
      await row.click();
      await expect(field(dialog, t.itemName)).toHaveValue(d.item);
      await expect(field(dialog, t.quantity)).toHaveValue(d.shownQuantity);
      await expect(field(dialog, t.unit)).toHaveValue("litre");
      await expect(field(dialog, t.note)).toHaveValue(d.note);
      // Saving unchanged keeps the quantity, whatever its digits.
      await saveItem(page, locale);
      await expect(sheet(page)).toHaveCount(0);
      await expect(status(page)).toHaveText(t.done.saved);
      await expect(row).toBeFocused();
      await expect(row).toContainText(d.amount);

      // An error stays in the sheet, keeps what was typed and points at the field.
      await row.click();
      await fillItem(page, locale, { name: d.second, quantity: "1,5", unit: "kg" });
      await saveItem(page, locale);
      await expect(alert(page)).toHaveText(t.errors.quantity);
      await expect(dialog).toBeVisible();
      await expect(field(dialog, t.quantity)).toBeFocused();
      await expect(field(dialog, t.quantity)).toHaveAttribute("aria-invalid", "true");
      await expect(field(dialog, t.quantity)).toHaveAccessibleDescription(t.errors.quantity);
      await expect(field(dialog, t.quantity)).toHaveValue("1,5");
      await expect(field(dialog, t.itemName)).toHaveValue(d.second);
      await expect(field(dialog, t.unit)).toHaveValue("kg");
      await expectLayout(page, locale);
      await field(dialog, t.quantity).fill("0");
      await saveItem(page, locale);
      await expect(alert(page)).toHaveText(t.errors.quantity);
      await expect(field(dialog, t.quantity)).toHaveValue("0");
      await expect(items(page)).toHaveCount(3);
      await fillItem(page, locale, { name: d.item, quantity: "", unit: "", note: "" });
      await saveItem(page, locale);
      await expect(sheet(page)).toHaveCount(0);
      await expect(status(page)).toHaveText(t.done.saved);
      await expect(row).not.toContainText(d.amount);
      await expect(row).not.toContainText(d.note);

      // Removing moves the focus to the next row, then the previous, then the heading.
      await removeItem(page, locale, itemRows(page).nth(1));
      await expect(sheet(page)).toHaveCount(0);
      await expect(names(page)).toHaveText([d.item, d.third]);
      await expect(status(page)).toHaveText(t.done.removed);
      await expect(itemRows(page).nth(1)).toBeFocused();
      await removeItem(page, locale, itemRows(page).nth(1));
      await expect(items(page)).toHaveCount(1);
      await expect(itemRows(page).first()).toBeFocused();
      await removeItem(page, locale, itemRows(page).first());
      await expect(items(page)).toHaveCount(0);
      await expect(heading(page)).toBeFocused();
      await expect(main(page).getByText(t.noItems)).toBeVisible();
      await addItem(page, locale, d.second);

      // The options of the list, then renaming in a sheet of its own.
      await openListOptions(page, locale);
      await expect(page.getByRole("dialog", { name: d.list, exact: true })).toBeVisible();
      await expectLayout(page, locale);
      await button(sheet(page), t.rename).click();
      const renameField = field(sheet(page), t.renameLabel);
      await expect(renameField).toHaveValue(d.list);
      await expect(renameField).toBeFocused();
      await expectLayout(page, locale);
      await renameField.fill(" ");
      await button(sheet(page), t.save).click();
      await expect(renameField).toHaveAccessibleDescription(t.errors.listNameRequired);
      await expect(renameField).toHaveAttribute("aria-invalid", "true");
      await expect(renameField).toBeFocused();
      await expect(renameField).toHaveValue(" ");
      await renameField.fill(d.renamed);
      await button(sheet(page), t.save).click();
      await expect(sheet(page)).toHaveCount(0);
      await expect(status(page)).toHaveText(t.done.renamed);
      await expect(heading(page)).toHaveText(d.renamed);
      await expect(options(page, locale)).toBeFocused();

      // Back to the lists: the latest change first.
      await main(page).getByRole("link", { name: d.m.back, exact: true }).click();
      await expect(page).toHaveURL(`${baseURL}/`);
      await createList(page, locale, d.list);
      await page.goto("/");
      const cards = main(page).getByRole("listitem").getByRole("link");
      await expect(cards).toHaveCount(2);
      await expect(cards.first()).toContainText(d.list);
      await expect(cards.first()).toContainText(d.counts[0]);
      await expect(cards.nth(1)).toContainText(d.renamed);
      await expect(cards.nth(1)).toContainText(d.counts[1]);
      await expectLayout(page, locale);
      await cards.nth(1).click();
      for (const count of [2, 3]) {
        await addItem(page, locale, d.second);
        await page.goto("/");
        await expect(cards.first()).toContainText(d.renamed);
        await expect(cards.first()).toContainText(d.counts[count]);
        await cards.first().click();
      }

      // Deleting asks first, and "No" has the focus, not the button that deletes.
      await expect(button(main(page), t.deleteConfirm)).toHaveCount(0);
      await options(page, locale).focus();
      await page.keyboard.press("Enter");
      await button(sheet(page), t.delete).focus();
      await page.keyboard.press("Enter");
      await expect(sheet(page).getByText(t.deleteText)).toBeVisible();
      await expect(page.getByRole("dialog", { name: t.deleteQuestion, exact: true })).toBeVisible();
      await expectLayout(page, locale);
      await expect(button(sheet(page), t.no)).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(sheet(page)).toHaveCount(0);
      await expect(options(page, locale)).toBeFocused();
      await page.keyboard.press("Enter");
      await button(sheet(page), t.delete).press("Enter");
      await expect(button(sheet(page), t.no)).toBeFocused();
      await page.keyboard.press("Shift+Tab");
      await expect(button(sheet(page), t.deleteConfirm)).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(`${baseURL}/`);
      await expect(cards).toHaveCount(1);
      await context.close();
    });

    test("actions on other items keep what is being typed", async ({ browser, baseURL }) => {
      const { context, page } = await openUser(browser, baseURL!, locale);
      await createList(page, locale, d.renamed);
      for (const name of [d.item, d.second, d.third]) await addItem(page, locale, name);
      const input = addField(page);
      await input.fill("add-draft");

      await itemRows(page).nth(1).click();
      await fillItem(page, locale, { quantity: "bad" });
      await saveItem(page, locale);
      await expect(alert(page)).toHaveText(t.errors.quantity);
      await expect(input).toHaveValue("add-draft");
      await fillItem(page, locale, { quantity: "2" });
      await saveItem(page, locale);
      await expect(status(page)).toHaveText(t.done.saved);
      await expect(input).toHaveValue("add-draft");
      await removeItem(page, locale, itemRows(page).nth(2));
      await expect(items(page)).toHaveCount(2);
      await expect(input).toHaveValue("add-draft");
      await renameList(page, locale, d.list);
      await expect(status(page)).toHaveText(t.done.renamed);
      await expect(input).toHaveValue("add-draft");

      // An add answered while a sheet is open leaves what is typed there, and the focus.
      const nextAction = await holdActions(page);
      await input.press("Enter");
      const add = await nextAction();
      await itemRows(page).first().click();
      await fillItem(page, locale, { name: "edit-draft", quantity: "8", unit: "can", note: "edit-note" });
      await field(sheet(page), t.itemName).focus();
      await add.continue();
      await expect(items(page)).toHaveCount(3);
      await expect(sheet(page)).toBeVisible();
      await expect(field(sheet(page), t.itemName)).toHaveValue("edit-draft");
      await expect(field(sheet(page), t.quantity)).toHaveValue("8");
      await expect(field(sheet(page), t.unit)).toHaveValue("can");
      await expect(field(sheet(page), t.note)).toHaveValue("edit-note");
      await expect(field(sheet(page), t.itemName)).toBeFocused();
      await context.close();
    });

    test("closing a sheet keeps nothing typed and shows no error on the page", async ({ browser, baseURL }) => {
      const { context, page } = await openUser(browser, baseURL!, locale);
      await createList(page, locale, d.renamed);
      await addItem(page, locale, d.second);
      const row = itemRows(page).first();
      const closers = [
        () => page.keyboard.press("Escape"),
        // Outside the sheet, above it.
        () => page.mouse.click(160, 5),
        async () => {
          await button(sheet(page), t.close).focus();
          await page.keyboard.press("Enter");
        },
      ];
      for (const close of closers) {
        await row.click();
        await expect(field(sheet(page), t.itemName)).toHaveValue(d.second);
        await fillItem(page, locale, { name: "not saved" });
        await close();
        await expect(sheet(page)).toHaveCount(0);
        await expect(row).toBeFocused();
      }
      // Only the keyboard sees the button that closes a sheet, and then it is large enough.
      await row.click();
      const dismiss = button(sheet(page), t.close);
      expect(await isClippedAway(dismiss)).toBe(true);
      await field(sheet(page), t.note).focus();
      await page.keyboard.press("Tab");
      for (let i = 0; i < 3 && !(await dismiss.evaluate((node) => node === document.activeElement)); i++) {
        await page.keyboard.press("Tab");
      }
      await expect(dismiss).toBeFocused();
      expect(await isClippedAway(dismiss)).toBe(false);
      expect((await dismiss.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await page.keyboard.press("Escape");
      await openListOptions(page, locale);
      await button(sheet(page), t.close).first().click();
      await expect(sheet(page)).toHaveCount(0);
      await expect(options(page, locale)).toBeFocused();
      for (const open of ["rename", "delete"] as const) {
        await openListOptions(page, locale);
        await button(sheet(page), open === "rename" ? t.rename : t.delete).click();
        await button(sheet(page), open === "rename" ? d.m.cancel : t.no).click();
        await expect(sheet(page)).toHaveCount(0);
        await expect(options(page, locale)).toBeFocused();
      }

      // An error belongs to its sheet and goes with it.
      await row.click();
      await fillItem(page, locale, { quantity: "0" });
      await saveItem(page, locale);
      await expect(sheet(page).getByRole("alert")).toHaveText(t.errors.quantity);
      await page.keyboard.press("Escape");
      await expect(sheet(page)).toHaveCount(0);
      await expect(row).toBeFocused();
      // The page renders after the dialog's close event, a frame or two later.
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      await page.waitForTimeout(250);
      await expect.soft(alert(page), "error left on the page after closing the sheet").toHaveCount(0);
      await row.click();
      await expect(sheet(page).getByRole("alert")).toHaveCount(0);
      await expect(field(sheet(page), t.quantity)).toHaveValue("");
      await context.close();
    });

    test("says when something was deleted elsewhere", async ({ browser, baseURL }) => {
      const { context, page } = await openUser(browser, baseURL!, locale);
      const listId = await createList(page, locale, d.renamed);
      for (const name of [d.item, d.second]) await addItem(page, locale, name);
      const remove = (name: string) =>
        query('DELETE FROM "ListItem" WHERE "listId" = $1 AND name = $2', [listId, name]);

      await remove(d.item);
      await removeItem(page, locale, itemRows(page).first());
      await expect(alert(page)).toHaveText(t.errors.itemGone);
      await expect(items(page)).toHaveCount(1);
      await page.keyboard.press("Escape");
      await expect(sheet(page)).toHaveCount(0);

      await itemRows(page).first().click();
      await fillItem(page, locale, { name: "kept text" });
      await remove(d.second);
      await saveItem(page, locale);
      await expect(alert(page)).toHaveText(t.errors.itemGone);
      await expect(items(page)).toHaveCount(0);
      await expect(field(sheet(page), t.itemName)).toHaveValue("kept text");
      await expect(button(sheet(page), t.removeItem)).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(sheet(page)).toHaveCount(0);
      // What opened it is gone, so the heading has the focus.
      await expect(heading(page)).toBeFocused();

      await query('DELETE FROM "GroceryList" WHERE id = $1', [listId]);
      await addField(page).fill(d.third);
      await button(addForm(page), t.add).click();
      await expect(alert(page).filter({ hasText: t.errors.listGone })).toBeVisible();
      await context.close();
    });

    test("an add that fails behind a newly typed item is shown, not lost", async ({ browser, baseURL }) => {
      const { context, page } = await openUser(browser, baseURL!, locale);
      await createList(page, locale, d.renamed);
      const nextAction = await holdActions(page);
      const form = addForm(page);
      const input = addField(page);

      await input.fill(d.item);
      await input.press("Enter");
      const first = await nextAction();
      await input.fill(d.third);
      await first.abort();

      const failed = main(page).getByRole("alert").filter({ hasText: d.item });
      await expect(failed).toContainText(t.errors.unavailable);
      await expect(input).toHaveValue(d.third);
      await expect(input).toBeFocused();
      await expect(button(form, t.retry)).toHaveAccessibleDescription(new RegExp(d.item));
      await expectLayout(page, locale);

      await button(form, t.dismiss).click();
      await expect(failed).toHaveCount(0);
      await expect(input).toBeFocused();
      await expect(input).toHaveValue(d.third);
      await expect(items(page)).toHaveCount(0);
      await context.close();
    });

    test("a double tap makes one row", async ({ browser, baseURL }) => {
      const { context, page, userId } = await openUser(browser, baseURL!, locale);
      await page.goto("/lists/new");
      await page.getByLabel(t.newName, { exact: true }).fill(d.renamed);
      await button(page, t.create).dblclick();
      await expect(page).toHaveURL(/\/lists\//);
      await addField(page).fill(d.second);
      await button(addForm(page), t.add).dblclick();
      await expect(status(page)).toHaveText(t.done.added);
      await page.reload();
      await expect(items(page)).toHaveCount(1);
      expect(await query('SELECT 1 FROM "GroceryList" WHERE "ownerId" = $1', [userId])).toHaveLength(1);
      await context.close();
    });

    test("another user's list looks like an unknown one", async ({ browser, baseURL }) => {
      const owner = await openUser(browser, baseURL!, locale);
      const stranger = await openUser(browser, baseURL!, locale);
      const listId = await createList(owner.page, locale, d.renamed);
      await addItem(owner.page, locale, d.second);

      const noScript = await openUser(browser, baseURL!, locale, false);
      const seen = [];
      for (const { context, page } of [stranger, noScript]) {
        for (const id of [listId, crypto.randomUUID(), "nonsense"]) {
          const response = await page.goto(`/lists/${id}`);
          // Not 404, so that the page is not blank without JavaScript.
          expect(response?.status()).toBe(200);
          await expect(page.getByRole("heading", { level: 1 })).toHaveText(d.m.notFound.title);
          await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
          await expect(main(page).getByText(d.m.notFound.text)).toBeVisible();
          await expect(page).toHaveTitle(`${d.m.notFound.title} | ${d.m.appName}`);
          const html = await (await context.request.get(`/lists/${id}`)).text();
          expect(html).not.toContain(d.renamed);
          expect(html).not.toContain(d.second);
          seen.push(await main(page).innerText());
        }
      }
      expect(new Set(seen).size).toBe(1);
      await noScript.context.close();

      // A forged ?sheet= on one's own list, with another's item, shows nothing of it.
      const own = await createList(stranger.page, locale, d.third);
      const [{ id: theirItem }] = await query<{ id: string }>('SELECT id FROM "ListItem" WHERE "listId" = $1', [listId]);
      for (const asked of [theirItem, listId, "nonsense", "item", "__proto__", "toString", "", `menu&sheet=delete`]) {
        await stranger.page.goto(`/lists/${own}?sheet=${asked}`);
        await expect(heading(stranger.page), asked).toHaveText(d.third);
        await expect(sheet(stranger.page), asked).toHaveCount(0);
        expect(await stranger.page.content(), asked).not.toContain(d.second);
        const html = await (await stranger.context.request.get(`/lists/${listId}?sheet=${asked}`)).text();
        expect(html, asked).not.toContain(d.second);
      }

      await owner.context.clearCookies({ name: "session" });
      await owner.page.goto(`/lists/${listId}`);
      await expect(owner.page).toHaveURL(`${baseURL}/sign-in?next=${encodeURIComponent(`/lists/${listId}`)}`);
      await owner.context.close();
      await stranger.context.close();
    });

    test("works without JavaScript", async ({ browser, baseURL }) => {
      const { context, page } = await openUser(browser, baseURL!, locale, false);
      await page.goto("/lists/new");
      await page.getByLabel(t.newName, { exact: true }).fill("  ");
      await button(page, t.create).click();
      await expect(alert(page)).toHaveText(t.errors.listNameRequired);
      const listId = await createList(page, locale, d.list);

      const form = addForm(page);
      const tooLong = "x".repeat(81);
      await addField(page).fill(tooLong);
      await button(form, t.add).click();
      await expect(alert(page)).toHaveText(t.errors.itemNameTooLong);
      await expect(addField(page)).toHaveValue(tooLong);
      await addField(page).fill(d.item);
      await button(form, t.add).click();
      await expect(status(page)).toHaveText(t.done.added);
      await expect(addField(page)).toHaveValue("");
      await expect(addField(page)).toBeFocused();
      await addField(page).fill(d.second);
      await button(form, t.add).click();
      await expect(items(page)).toHaveCount(2);
      await expect(sheet(page)).toHaveCount(0);
      await expectLayout(page, locale);

      // The row loads the page again with its sheet in it.
      const row = itemRows(page).first();
      const itemId = (await row.getAttribute("id"))!.slice("open-".length);
      await row.click();
      await expect(page).toHaveURL(`${baseURL}/lists/${listId}?sheet=${itemId}`);
      await expect(field(sheet(page), t.itemName)).toHaveValue(d.item);
      // Nothing that would need scripts to work.
      await expect(button(sheet(page), d.m.cancel)).toHaveCount(0);
      await expect(button(sheet(page), t.close)).toHaveCount(0);
      await expectLayout(page, locale);
      await fillItem(page, locale, { quantity: "0", unit: "litre" });
      await tapScrolled(button(sheet(page), t.save));
      await expect(sheet(page).getByRole("alert")).toHaveText(t.errors.quantity);
      await expect(field(sheet(page), t.quantity)).toHaveValue("0");
      await expect(field(sheet(page), t.unit)).toHaveValue("litre");
      await fillItem(page, locale, { quantity: d.quantity });
      await tapScrolled(button(sheet(page), t.save));
      await expect(status(page)).toHaveText(t.done.saved);
      await expect(sheet(page)).toHaveCount(0);
      await expect(row).toContainText(d.amount);
      await itemRows(page).nth(1).click();
      await tapScrolled(button(sheet(page), t.removeItem));
      await expect(status(page)).toHaveText(t.done.removed);
      await expect(sheet(page)).toHaveCount(0);
      await expect(items(page)).toHaveCount(1);

      await options(page, locale).click();
      await expect(page).toHaveURL(/\?sheet=menu$/);
      await tapScrolled(button(sheet(page), t.rename));
      await expect(page).toHaveURL(/\?sheet=rename$/);
      await field(sheet(page), t.renameLabel).fill("  ");
      await tapScrolled(button(sheet(page), t.save));
      await expect(sheet(page).getByRole("alert")).toHaveText(t.errors.listNameRequired);
      await field(sheet(page), t.renameLabel).fill(d.renamed);
      await tapScrolled(button(sheet(page), t.save));
      await expect(status(page)).toHaveText(t.done.renamed);
      await expect(sheet(page)).toHaveCount(0);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(d.renamed);

      // Deleted meanwhile: the form still gets an answer to read.
      await itemRows(page).first().click();
      await query('DELETE FROM "ListItem" WHERE "listId" = $1', [listId]);
      await tapScrolled(button(sheet(page), t.removeItem));
      await expect(alert(page)).toHaveText(t.errors.itemGone);
      const second = await createList(page, locale, d.third);
      await query('DELETE FROM "GroceryList" WHERE id = $1', [second]);
      await addField(page).fill(d.second);
      await button(addForm(page), t.add).click();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(d.m.notFound.title);

      await page.goto(`/lists/${listId}`);
      await options(page, locale).click();
      await tapScrolled(button(sheet(page), t.delete));
      await expect(page).toHaveURL(/\?sheet=delete$/);
      await expect(button(sheet(page), t.no)).toHaveCount(0);
      await tapScrolled(button(sheet(page), t.deleteConfirm));
      await expect(page).toHaveURL(`${baseURL}/`);
      await expect(page.getByRole("heading", { level: 2 })).toHaveText(t.emptyTitle);
      await context.close();
    });
  });
}

// How the pages behave while an answer is on its way does not depend on the language.
test.describe("slow and lost answers", () => {
  const t = en.lists;

  async function openList(browser: Browser, baseURL: string) {
    const user = await openUser(browser, baseURL, "en");
    const listId = await createList(user.page, "en", "Weekly");
    const form = addForm(user.page);
    const input = addField(user.page);
    const stored = async () =>
      (
        await query<{ name: string }>(
          'SELECT name FROM "ListItem" WHERE "listId" = $1 ORDER BY "createdAt", id',
          [listId],
        )
      ).map((row) => row.name);
    const send = async (name: string) => {
      await input.fill(name);
      await input.press("Enter");
    };
    return { ...user, listId, form, input, stored, send };
  }

  test("the next item can be typed and sent while an add is pending", async ({ browser, baseURL }) => {
    const { context, page, input, stored, send } = await openList(browser, baseURL!);
    const nextAction = await holdActions(page);

    await send("Milk");
    const first = await nextAction();
    await expect(input).toHaveValue("");
    await expect(input).toBeFocused();
    await page.keyboard.type("Eggs");
    await expect(input).toHaveValue("Eggs");
    await page.keyboard.press("Enter");
    await expect(input).toHaveValue("");
    await page.keyboard.type("Bre");

    await first.continue();
    await (await nextAction()).continue();
    await expect(names(page)).toHaveText(["Milk", "Eggs"]);
    await expect(input).toHaveValue("Bre");
    await expect(input).toBeFocused();
    expect(await stored()).toEqual(["Milk", "Eggs"]);
    await context.close();
  });

  test("a refused add goes back into the empty form, and the next one still arrives", async ({ browser, baseURL }) => {
    const { context, page, input, stored, send } = await openList(browser, baseURL!);
    const nextAction = await holdActions(page);
    const tooLong = "R".repeat(81);

    await send(tooLong);
    const first = await nextAction();
    await send("Eggs");
    await first.continue();
    await (await nextAction()).continue();

    await expect(names(page)).toHaveText(["Eggs"]);
    await expect(alert(page)).toHaveText(t.errors.itemNameTooLong);
    await expect(input).toHaveValue(tooLong);
    await expect(input).toHaveAttribute("aria-invalid", "true");
    expect(await stored()).toEqual(["Eggs"]);
    await context.close();
  });

  test("two failed adds are both kept, and retrying lost answers makes no duplicate", async ({ browser, baseURL }) => {
    const { context, page, form, input, stored, send } = await openList(browser, baseURL!);
    const nextAction = await holdActions(page);

    await send("Milk");
    const first = await nextAction();
    await send("Eggs");
    await loseAnswer(first);
    // Milk is back in the form, so Eggs is listed by name.
    await expect(input).toHaveValue("Milk");
    await loseAnswer(await nextAction());
    const failed = main(page).getByRole("alert").filter({ hasText: "Eggs" });
    await expect(failed).toContainText(t.errors.unavailable);
    await expect(input).toHaveValue("Milk");
    expect(await stored()).toEqual(["Milk", "Eggs"]);

    // Sending the restored form again, then the listed one.
    await input.press("Enter");
    await (await nextAction()).continue();
    await expect(status(page)).toHaveText(t.done.added);
    await button(form, t.retry).click();
    await (await nextAction()).continue();
    await expect(failed).toHaveCount(0);
    await expect(status(page)).toHaveText(t.done.added);
    await expect(names(page)).toHaveText(["Milk", "Eggs"]);
    await expect(input).toHaveValue("");
    expect(await stored()).toEqual(["Milk", "Eggs"]);
    await context.close();
  });

  // Back brings the list page back as it was first shown. No two different items
  // may then be sent as the same one.
  async function leaveAndGoBack(page: Page) {
    await toTabs(page);
    await page.goBack();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Weekly");
  }

  test("an add that failed is still listed after Back and another add", async ({ browser, baseURL }) => {
    const { context, page, input, stored, send } = await openList(browser, baseURL!);
    const nextAction = await holdActions(page);
    await send("Milk");
    await (await nextAction()).abort();
    await expect(alert(page)).toHaveText(t.errors.unavailable);

    await leaveAndGoBack(page);
    await send("Eggs");
    await (await nextAction()).continue();

    await expect(names(page)).toHaveText(["Eggs"]);
    await expect(alert(page).filter({ hasText: "Milk" })).toContainText(t.errors.unavailable);
    await expect(input).toHaveValue("");
    expect(await stored()).toEqual(["Eggs"]);
    await context.close();
  });

  test("an add pending on Back and a second one that fails are both kept", async ({ browser, baseURL }) => {
    const { context, page, input, stored, send } = await openList(browser, baseURL!);
    const nextAction = await holdActions(page);
    await send("Milk");
    const first = await nextAction();

    await leaveAndGoBack(page);
    await send("Eggs");
    // Something else typed, so that the failed one has to be listed.
    await input.fill("Bre");
    const second = await nextAction();
    const answered = page.waitForResponse((r) => Boolean(r.request().headers()["next-action"]));
    await first.continue();
    await (await answered).finished();
    // Nothing on the page shows that the first answer has been handled, and it
    // is what would take a second item with the same key along.
    await page.waitForTimeout(500);
    await second.abort();

    await expect(alert(page).filter({ hasText: "Eggs" })).toContainText(t.errors.unavailable);
    await expect(input).toHaveValue("Bre");
    await expect.poll(stored).toEqual(["Milk"]);
    await context.close();
  });

  test("a restored item sent unchanged after a lost answer makes one row", async ({ browser, baseURL }) => {
    const { context, page, input, stored, send } = await openList(browser, baseURL!);
    const nextAction = await holdActions(page);
    await send("Milk");
    await loseAnswer(await nextAction());
    await expect(input).toHaveValue("Milk");

    await input.press("Enter");
    await (await nextAction()).continue();

    await expect(status(page)).toHaveText(t.done.added);
    await expect(names(page)).toHaveText(["Milk"]);
    await expect(alert(page)).toHaveCount(0);
    expect(await stored()).toEqual(["Milk"]);
    await context.close();
  });

  test("Try again keeps what is being typed", async ({ browser, baseURL }) => {
    const { context, page, form, input, stored, send } = await openList(browser, baseURL!);
    const nextAction = await holdActions(page);

    await send("Milk");
    const first = await nextAction();
    await input.fill("Bre");
    await loseAnswer(first);
    await button(form, t.retry).click();
    await (await nextAction()).continue();

    await expect(names(page)).toHaveText(["Milk"]);
    await expect(main(page).getByRole("alert")).toHaveCount(0);
    await expect(input).toHaveValue("Bre");
    await expect(input).toBeFocused();
    expect(await stored()).toEqual(["Milk"]);
    await context.close();
  });

  test("leaving by the arrow and a tab during pending adds is immediate and loses neither", async ({ browser, baseURL }) => {
    const { context, page, stored, send } = await openList(browser, baseURL!);
    const nextAction = await holdActions(page);

    await send("Milk");
    await send("Eggs");
    const first = await nextAction();
    await main(page).getByRole("link", { name: en.back, exact: true }).click();
    // No answer has arrived yet.
    await expect(page).toHaveURL(`${baseURL}/`, { timeout: 3_000 });
    await page.getByRole("navigation").getByRole("link", { name: en.profile.title }).click();
    await expect(page).toHaveURL(`${baseURL}/profile`, { timeout: 3_000 });
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(en.profile.title);
    await first.continue();
    await (await nextAction()).continue();

    // Sorted: after leaving the page, one request can overtake the other.
    await expect.poll(async () => (await stored()).sort()).toEqual(["Eggs", "Milk"]);
    await context.close();
  });

  test("a session that ran out during an add leads to sign-in without an error", async ({ browser, baseURL }) => {
    const { context, page, userId, stored, send } = await openList(browser, baseURL!);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => void (message.type() === "error" && errors.push(message.text())));

    await query('DELETE FROM "Session" WHERE "userId" = $1', [userId]);
    await send("Milk");

    await expect(page).toHaveURL(/\/sign-in\?next=%2Flists%2F/);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByText(en.lists.errors.unavailable)).toHaveCount(0);
    await expect(page.getByText("Milk")).toHaveCount(0);
    expect(errors).toEqual([]);
    expect(await stored()).toEqual([]);
    await context.close();
  });

  test("a double tap on Dismiss removes only one of two failed adds", async ({ browser, baseURL }) => {
    const { context, page, form, input, send } = await openList(browser, baseURL!);
    const nextAction = await holdActions(page);
    await send("Milk");
    await send("Eggs");
    // Something typed meanwhile, so that both are listed.
    await input.fill("Bre");
    await (await nextAction()).abort();
    await (await nextAction()).abort();
    const dismiss = button(form, t.dismiss);
    await expect(dismiss).toHaveCount(2);

    // The bar is at the bottom: the entry above moves down under the finger.
    await dismiss.last().scrollIntoViewIfNeeded();
    const before = (await dismiss.last().boundingBox())!;
    await dismiss.last().dblclick();

    await expect(dismiss).toHaveCount(1);
    await expect(main(page).getByRole("alert")).toContainText("Milk");
    // The one left moved under the finger, so the second tap did land on it.
    expect((await dismiss.boundingBox())!.y).toBeCloseTo(before.y, 0);
    await context.close();
  });

  test("reloading asks first while an add is unsaved, and not once all are saved", async ({ browser, baseURL }) => {
    const { context, page, form, input, stored, send } = await openList(browser, baseURL!);
    const nextAction = await holdActions(page);
    const dialogs: string[] = [];
    page.on("dialog", (dialog) => {
      dialogs.push(dialog.type());
      void dialog.dismiss();
    });
    const tryReload = () => page.evaluate(() => void setTimeout(() => location.reload()));

    // While pending.
    await send("Milk");
    const first = await nextAction();
    await tryReload();
    await expect.poll(() => dialogs).toEqual(["beforeunload"]);

    // While listed as failed.
    await input.fill("Bre");
    await first.abort();
    await expect(button(form, t.retry)).toBeVisible();
    await tryReload();
    await expect.poll(() => dialogs).toEqual(["beforeunload", "beforeunload"]);

    await button(form, t.retry).click();
    await (await nextAction()).continue();
    await expect(names(page)).toHaveText(["Milk"]);
    await expect(main(page).getByRole("alert")).toHaveCount(0);
    await page.reload();
    await expect(names(page)).toHaveText(["Milk"]);
    expect(dialogs).toHaveLength(2);
    expect(await stored()).toEqual(["Milk"]);
    await context.close();
  });

  test("a sheet cannot be closed while saving, and nothing in it changes", async ({ browser, baseURL }) => {
    const { context, page, listId } = await openList(browser, baseURL!);
    await addItem(page, "en", "Milk");
    const row = itemRows(page).first();
    const unit = field(sheet(page), t.unit);
    await row.click();
    await unit.selectOption("kg");
    const nextAction = await holdActions(page);
    await saveItem(page, "en");
    const save = await nextAction();

    await expect(unit.locator("option:not([value=kg]):enabled")).toHaveCount(0);
    await unit.focus();
    for (const key of ["ArrowDown", "ArrowUp", "l"]) await page.keyboard.press(key);
    await expect(unit).toHaveValue("kg");
    await expect(field(sheet(page), t.itemName)).not.toBeEditable();
    for (const name of [t.save, t.removeItem, t.close]) await expect(button(sheet(page), name)).toBeDisabled();
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press("Escape");
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    }
    await page.mouse.click(160, 5);
    await expect(sheet(page)).toBeVisible();
    expect(await sheet(page).evaluate((node) => node.matches(":modal"))).toBe(true);

    await save.continue();
    await expect(sheet(page)).toHaveCount(0);
    await expect(status(page)).toHaveText(t.done.saved);
    expect(await query('SELECT unit FROM "ListItem" WHERE "listId" = $1', [listId])).toEqual([{ unit: "kg" }]);
    // Free to change again.
    await row.click();
    await expect(unit.locator("option:disabled")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(sheet(page)).toHaveCount(0);
    await context.close();
  });

  test("the rename and delete sheets cannot be closed while on their way", async ({ browser, baseURL }) => {
    const { context, page } = await openList(browser, baseURL!);
    for (const kind of ["rename", "delete"] as const) {
      await openListOptions(page, "en");
      await button(sheet(page), kind === "rename" ? t.rename : t.delete).click();
      const nextAction = await holdActions(page);
      await button(sheet(page), kind === "rename" ? t.save : t.deleteConfirm).click();
      const request = await nextAction();
      await expect(button(sheet(page), kind === "rename" ? en.cancel : t.no)).toBeDisabled();
      await expect(button(sheet(page), kind === "rename" ? t.save : t.deleteConfirm)).toBeDisabled();
      for (let i = 0; i < 3; i++) {
        await page.keyboard.press("Escape");
        await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      }
      await page.mouse.click(160, 5);
      await expect(sheet(page)).toBeVisible();
      await request.continue();
      await expect(sheet(page)).toHaveCount(0);
      await page.unrouteAll({ behavior: "wait" });
    }
    await expect(page).toHaveURL(`${baseURL}/`);
    await context.close();
  });

  test("an offline save, rename or delete says so in the sheet, keeps the text and can be repeated", async ({ browser, baseURL }) => {
    const { context, page, listId } = await openList(browser, baseURL!);
    await addItem(page, "en", "Milk");
    const stored = () =>
      query('SELECT name FROM "ListItem" WHERE "listId" = $1', [listId]);

    await itemRows(page).first().click();
    await fillItem(page, "en", { name: "Oat milk" });
    await context.setOffline(true);
    await saveItem(page, "en");
    await expect(sheet(page).getByRole("alert")).toHaveText(t.errors.unavailable);
    await expect(field(sheet(page), t.itemName)).toHaveValue("Oat milk");
    await context.setOffline(false);
    await saveItem(page, "en");
    await expect(sheet(page)).toHaveCount(0);
    expect(await stored()).toEqual([{ name: "Oat milk" }]);

    await openListOptions(page, "en");
    await button(sheet(page), t.rename).click();
    await field(sheet(page), t.renameLabel).fill("Friday");
    await context.setOffline(true);
    await button(sheet(page), t.save).click();
    await expect(sheet(page).getByRole("alert")).toHaveText(t.errors.unavailable);
    await expect(field(sheet(page), t.renameLabel)).toHaveValue("Friday");
    await context.setOffline(false);
    await button(sheet(page), t.save).click();
    await expect(sheet(page)).toHaveCount(0);
    await expect(heading(page)).toHaveText("Friday");

    await openListOptions(page, "en");
    await button(sheet(page), t.delete).click();
    await context.setOffline(true);
    await button(sheet(page), t.deleteConfirm).click();
    await expect(sheet(page).getByRole("alert")).toHaveText(t.errors.unavailable);
    await context.setOffline(false);
    await button(sheet(page), t.deleteConfirm).click();
    await expect(page).toHaveURL(`${baseURL}/`);
    await context.close();
  });

  test("a double tap sends one add while the answer is slow", async ({ browser, baseURL }) => {
    const { context, page, form, input, stored } = await openList(browser, baseURL!);
    let sent = 0;
    page.on("request", (request) => void (sent += request.headers()["next-action"] ? 1 : 0));
    const nextAction = await holdActions(page);

    await input.fill("Milk");
    await button(form, t.add).dblclick();
    await (await nextAction()).continue();
    await expect(status(page)).toHaveText(t.done.added);
    await expect(names(page)).toHaveText(["Milk"]);
    await expect(main(page).getByRole("alert")).toHaveCount(0);
    expect(sent).toBe(1);
    expect(await stored()).toEqual(["Milk"]);
    await context.close();
  });

  test("a slow Remove keeps the add field's text and returns the focus to the next row", async ({ browser, baseURL }) => {
    const { context, page, input } = await openList(browser, baseURL!);
    for (const name of ["Milk", "Eggs"]) await addItem(page, "en", name);
    await input.fill("Bre");
    const nextAction = await holdActions(page);

    await removeItem(page, "en", itemRows(page).first());
    const removal = await nextAction();
    await expect(sheet(page)).toBeVisible();
    await removal.continue();

    await expect(sheet(page)).toHaveCount(0);
    await expect(names(page)).toHaveText(["Eggs"]);
    await expect(status(page)).toHaveText(t.done.removed);
    await expect(itemRows(page).first()).toBeFocused();
    await expect(input).toHaveValue("Bre");
    await context.close();
  });

  test("the same message twice is a new node in the same live region", async ({ browser, baseURL }) => {
    const { context, page } = await openList(browser, baseURL!);
    type Marked = Element & { seen?: boolean };
    const mark = () =>
      status(page).evaluate((region: Marked) => {
        region.seen = true;
        (region.firstElementChild as Marked).seen = true;
      });
    const marks = () =>
      status(page).evaluate((region: Marked) => ({
        region: Boolean(region.seen),
        message: Boolean((region.firstElementChild as Marked | null)?.seen),
      }));
    for (const name of ["Milk", "Eggs", "Bread"]) await addItem(page, "en", name);

    await expect(status(page)).toHaveText(t.done.added);
    await mark();
    await addItem(page, "en", "Rice");
    await expect(status(page)).toHaveText(t.done.added);
    await expect.poll(marks).toEqual({ region: true, message: false });

    await removeItem(page, "en", itemRows(page).first());
    await expect(status(page)).toHaveText(t.done.removed);
    await mark();
    await removeItem(page, "en", itemRows(page).first());
    await expect(items(page)).toHaveCount(2);
    await expect.poll(marks).toEqual({ region: true, message: false });
    await expect(status(page)).toHaveText(t.done.removed);
    await context.close();
  });

  test("the list limit does not mark the name as wrong", async ({ browser, baseURL }) => {
    const { context, page, userId } = await openUser(browser, baseURL!, "en");
    await query(
      `INSERT INTO "GroceryList" (id, "ownerId", name, "updatedAt")
       SELECT gen_random_uuid(), $1, 'Filler', now() FROM generate_series(1, 100)`,
      [userId],
    );
    await page.goto("/lists/new");
    const name = page.getByLabel(t.newName, { exact: true });
    await name.fill("One more");
    await button(page, t.create).click();

    await expect(alert(page)).toHaveText(t.errors.listLimit);
    await expect(name).not.toHaveAttribute("aria-invalid");
    await expect(name).toHaveAccessibleDescription(t.errors.listLimit);
    await expect(name).toHaveValue("One more");
    await expect(name).toBeFocused();
    await context.close();
  });
});

// A failed add is still reported after the user has left the list, until the
// page is loaded again: so these move between pages by links only.
const notice = (page: Page, locale: Locale) =>
  page.getByRole("region", { name: data[locale].m.lists.notSavedTitle, exact: true });
const tabs = (page: Page) => page.getByRole("navigation").getByRole("link");

/** To Lists, New list or Profile by the tab; History is reached through Profile. */
async function openTab(page: Page, locale: Locale, tab: "lists" | "new" | "inbox" | "profile") {
  const m = data[locale].m;
  const name = { lists: m.lists.title, new: m.lists.newList, inbox: m.inbox.title, profile: m.profile.title }[tab];
  // A list page has no tabs.
  await toTabs(page);
  if (tab === "inbox") await openFromProfile(page, "/inbox");
  else await page.getByRole("navigation").getByRole("link", { name, exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
}

async function openCard(page: Page, name: string) {
  await main(page).getByRole("link").filter({ hasText: name }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
}

/** Creates a list and holds every server action from then on. */
async function openHeldList(browser: Browser, baseURL: string, locale: Locale, name: string) {
  const user = await openUser(browser, baseURL, locale);
  const listId = await createList(user.page, locale, name);
  const form = addForm(user.page);
  const input = addField(user.page);
  const send = async (item: string) => {
    await input.fill(item);
    await input.press("Enter");
  };
  const nextAction = await holdActions(user.page);
  return { ...user, listId, form, input, send, nextAction };
}

const storedIn = async (userId: string) =>
  (
    await query<{ name: string }>(
      `SELECT i.name FROM "ListItem" i JOIN "GroceryList" l ON l.id = i."listId"
       WHERE l."ownerId" = $1 ORDER BY i."createdAt", i.id`,
      [userId],
    )
  ).map((row) => row.name);

/** Tries to reload, and dismisses the warning if there is one. */
function watchReload(page: Page) {
  const dialogs: string[] = [];
  page.on("dialog", (dialog) => {
    dialogs.push(dialog.type());
    void dialog.dismiss();
  });
  return {
    dialogs,
    tryReload: () => page.evaluate(() => void setTimeout(() => location.reload())),
  };
}

for (const locale of ["en", "ar"] as const) {
  const d = data[locale];
  const t = d.m.lists;

  test.describe(`adds that fail after leaving the list, in ${locale}`, () => {
    test("are reported on the other page, without stealing focus, and can be dismissed", async ({ browser, baseURL }) => {
      const { context, page, userId, send, nextAction } = await openHeldList(browser, baseURL!, locale, d.list);
      await send(d.item);
      const add = await nextAction();
      await openTab(page, locale, "new");
      const newName = page.getByLabel(t.newName, { exact: true });
      await newName.fill("typing");
      await expect(notice(page, locale)).toHaveCount(0);
      await add.abort();

      const region = notice(page, locale);
      const live = region.getByRole("alert");
      await expect(live).toHaveCount(1);
      for (const text of [d.item, d.list, t.notSaved, t.errors.unavailable]) {
        await expect(live).toContainText(text);
      }
      await expect(newName).toBeFocused();
      await expect(newName).toHaveValue("typing");

      for (const name of [t.retry, t.dismiss]) {
        const control = button(region, name);
        await expect(control).toBeInViewport({ ratio: 1 });
        const box = (await control.boundingBox())!;
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.width).toBeGreaterThanOrEqual(44);
        await expect(control).toHaveAccessibleDescription(new RegExp(d.item));
      }
      await expectLayout(page, locale);

      // Every tab is in sight and nothing covers it.
      for (const tab of await tabs(page).all()) {
        await expect(tab).toBeInViewport({ ratio: 1 });
        await tab.click({ trial: true });
      }
      await openTab(page, locale, "inbox");
      await expect(live).toContainText(d.item);

      await button(region, t.dismiss).click();
      await expect(region).toHaveCount(0);
      await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
      expect(await storedIn(userId)).toEqual([]);
      await context.close();
    });

    test("show once on their own list, also after leaving and coming back", async ({ browser, baseURL }) => {
      const { context, page, form, input, send, nextAction } = await openHeldList(browser, baseURL!, locale, d.renamed);
      const inForm = main(page).getByRole("alert").filter({ hasText: d.item });
      const comeBack = async () => {
        await openTab(page, locale, "lists");
        await openCard(page, d.renamed);
      };

      // Failing into an empty form puts the item back into it.
      await send(d.item);
      await (await nextAction()).abort();
      await expect(input).toHaveValue(d.item);
      await expect(main(page).getByRole("alert")).toHaveText(t.errors.unavailable);
      await expect(notice(page, locale)).toHaveCount(0);

      // The form goes with the page, so the item is listed.
      await openTab(page, locale, "inbox");
      await expect(notice(page, locale).getByRole("alert")).toHaveCount(1);
      await expect(notice(page, locale)).toContainText(d.item);
      for (let visit = 0; visit < 2; visit++) {
        await comeBack();
        await expect(inForm).toHaveCount(1);
        await expect(button(form, t.retry)).toHaveCount(1);
        await expect(notice(page, locale)).toHaveCount(0);
        await expect(input).toHaveValue("");
      }

      // Left and back again before the answer fails.
      await button(form, t.dismiss).click();
      await send(d.second);
      const add = await nextAction();
      await comeBack();
      await add.abort();
      await expect(main(page).getByRole("alert")).toHaveCount(1);
      await expect(main(page).getByRole("alert")).toContainText(d.second);
      await expect(notice(page, locale)).toHaveCount(0);
      await context.close();
    });

    test("are saved once by Try again in the notice, also after a lost answer", async ({ browser, baseURL }) => {
      const { context, page, userId, send, nextAction } = await openHeldList(browser, baseURL!, locale, d.renamed);
      for (const [item, fail] of [
        [d.second, (route: Route) => route.abort()],
        [d.third, loseAnswer],
      ] as const) {
        await send(item);
        const add = await nextAction();
        await openTab(page, locale, "inbox");
        await fail(add);
        await button(notice(page, locale), t.retry).click();
        await (await nextAction()).continue();
        await expect(notice(page, locale)).toHaveCount(0);
        await openTab(page, locale, "lists");
        await openCard(page, d.renamed);
        await expect(names(page).filter({ hasText: item })).toHaveCount(1);
      }
      await expect(names(page)).toHaveText([d.second, d.third]);
      await expect(main(page).getByRole("alert")).toHaveCount(0);
      expect(await storedIn(userId)).toEqual([d.second, d.third]);
      await context.close();
    });

    test("from two lists are both shown, and a deleted list is said clearly", async ({ browser, baseURL }) => {
      const { context, page, userId } = await openUser(browser, baseURL!, locale);
      const first = await createList(page, locale, d.renamed);
      await createList(page, locale, d.list);
      await openTab(page, locale, "lists");
      const nextAction = await holdActions(page);
      for (const [list, item] of [[d.renamed, d.second], [d.list, d.item]]) {
        await openCard(page, list);
        const input = addField(page);
        await input.fill(item);
        await input.press("Enter");
        const add = await nextAction();
        await openTab(page, locale, "lists");
        await add.abort();
        await expect(notice(page, locale)).toContainText(item);
      }

      const entries = notice(page, locale).getByRole("listitem");
      await expect(entries).toHaveCount(2);
      for (const [i, texts] of [[d.second, d.renamed], [d.item, d.list]].entries()) {
        for (const text of texts) await expect(entries.nth(i)).toContainText(text);
      }
      for (const tab of await tabs(page).all()) await tab.click({ trial: true });

      await query('DELETE FROM "GroceryList" WHERE id = $1', [first]);
      await openTab(page, locale, "inbox");
      await button(entries.first(), t.retry).click();
      await (await nextAction()).continue();
      const gone = entries.filter({ hasText: d.second });
      await expect(gone).toContainText(t.errors.listGone);
      await expect(entries).toHaveCount(2);
      await button(gone, t.dismiss).click();
      await expect(entries).toHaveCount(1);
      await expect(entries).toContainText(d.item);
      await button(entries, t.dismiss).click();
      await expect(notice(page, locale)).toHaveCount(0);
      expect(await storedIn(userId)).toEqual([]);
      await context.close();
    });

    test("are forgotten on signing out, and the next user gets nothing", async ({ browser, baseURL }) => {
      const { context, page, userId, send, nextAction } = await openHeldList(browser, baseURL!, locale, d.renamed);
      // One has failed, and one is still on its way.
      await send(d.item);
      const failing = await nextAction();
      await openTab(page, locale, "lists");
      await failing.abort();
      await expect(notice(page, locale)).toContainText(d.item);
      await openCard(page, d.renamed);
      const input = addField(page);
      await input.fill(d.second);
      await input.press("Enter");
      const pending = await nextAction();
      await openTab(page, locale, "profile");
      await page.evaluate(() => Object.assign(window, { kept: true }));

      // It asks first, and does not wait for the add that is on its way.
      await button(page, d.m.profile.signOut).click();
      await expect(alert(page)).toContainText(d.m.profile.unsaved);
      await button(page, d.m.profile.signOutAnyway).click();
      await expect(page).toHaveURL(`${baseURL}/sign-in`);
      await expect(notice(page, locale)).toHaveCount(0);
      // The whole page was loaded, which drops what still waited to be sent.
      expect(await page.evaluate(() => "kept" in window)).toBe(false);
      await expect(page.getByText(d.m.signIn.unsaved)).toHaveCount(0);
      expect(await query('SELECT 1 FROM "Session" WHERE "userId" = $1', [userId])).toEqual([]);
      await page.waitForLoadState("networkidle");
      await page.evaluate(() => Object.assign(window, { kept: true }));

      // Signed in on the same page, without loading it again.
      const next = await createSession();
      await page.getByRole("textbox", { name: d.m.signIn.phone, exact: true }).fill(`0${next.phone.slice(4)}`);
      await button(page, d.m.signIn.sendCode).click();
      await (await nextAction()).continue();
      const code = page.getByRole("textbox", { name: d.m.signIn.code, exact: true });
      await expect(code).toBeVisible();
      await setCode(next.phone, "424242");
      await code.fill("424242");
      await button(page, d.m.signIn.verify).click();
      await (await nextAction()).continue();
      await expect(page).toHaveURL(`${baseURL}/`);
      expect(await page.evaluate(() => "kept" in window)).toBe(true);

      await pending.abort();
      await expect(page.getByRole("heading", { level: 2 })).toHaveText(t.emptyTitle);
      await openTab(page, locale, "inbox");
      await expect(notice(page, locale)).toHaveCount(0);
      const { dialogs, tryReload } = watchReload(page);
      const loaded = page.waitForEvent("load");
      await tryReload();
      await loaded;
      expect(dialogs).toEqual([]);
      expect(await storedIn(next.userId)).toEqual([]);
      expect(await storedIn(userId)).toEqual([]);
      await context.close();
    });

    test("are not shown or sent once the session has run out", async ({ browser, baseURL }) => {
      for (const then of ["leaves", "retries"]) {
        const { context, page, userId, send, nextAction } = await openHeldList(browser, baseURL!, locale, d.renamed);
        await send(d.second);
        const add = await nextAction();
        await openTab(page, locale, "inbox");
        await add.abort();
        await expect(notice(page, locale)).toContainText(d.second);
        await page.unrouteAll();

        await query('DELETE FROM "Session" WHERE "userId" = $1', [userId]);
        if (then === "leaves") {
          await page.getByRole("navigation").getByRole("link", { name: d.m.profile.title, exact: true }).click();
        } else {
          await button(notice(page, locale), t.retry).click();
        }
        await expect(page, then).toHaveURL(/\/sign-in/);
        await expect(notice(page, locale), then).toHaveCount(0);
        expect(await storedIn(userId)).toEqual([]);
        await context.close();
      }
    });

    test("are not sent for someone who has signed in since", async ({ browser, baseURL }) => {
      const { context, page, userId, send, nextAction } = await openHeldList(browser, baseURL!, locale, d.renamed);
      await send(d.second);
      const add = await nextAction();
      await openTab(page, locale, "inbox");
      await add.abort();
      await expect(notice(page, locale)).toContainText(d.second);
      await page.unrouteAll();

      // As if in another tab of the same browser.
      const next = await signIn(context, baseURL!);
      await button(notice(page, locale), t.retry).click();
      await expect(notice(page, locale)).toHaveCount(0);
      await expect(page).toHaveURL(`${baseURL}/`);
      await expect(page.getByRole("heading", { level: 2 })).toHaveText(t.emptyTitle);
      expect(await storedIn(userId)).toEqual([]);
      expect(await storedIn(next.userId)).toEqual([]);
      await context.close();
    });
  });
}

test("leaving asks first on any page while an add has failed", async ({ browser, baseURL }) => {
  const t = en.lists;
  const { context, page, form, input, send, nextAction } = await openHeldList(browser, baseURL!, "en", "Weekly");
  const { dialogs, tryReload } = watchReload(page);
  const asks = async (count: number) => {
    await tryReload();
    await expect.poll(() => dialogs.length).toBe(count);
  };

  // Put back into the add form, then also after leaving the page.
  await send("Milk");
  await (await nextAction()).abort();
  await expect(input).toHaveValue("Milk");
  await expect(button(form, t.retry)).toHaveCount(0);
  await asks(1);
  await openTab(page, "en", "inbox");
  await expect(notice(page, "en")).toContainText("Milk");
  await asks(2);
  expect(dialogs).toEqual(["beforeunload", "beforeunload"]);

  await button(notice(page, "en"), t.dismiss).click();
  await expect(notice(page, "en")).toHaveCount(0);
  const loaded = page.waitForEvent("load");
  await tryReload();
  await loaded;
  expect(dialogs).toHaveLength(2);
  await context.close();
});
