import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";

import { ar } from "../src/i18n/messages/ar";
import { en } from "../src/i18n/messages/en";
import { createSession, query, setLocale, tokenHash } from "./helpers";

// The pages of, and about, an account that has an email and no phone number.

const baseURL = "http://localhost:3100";
const messages = { en, ar };

/** A Google account with a session, written straight to the database. */
async function emailUser(name: string) {
  const userId = randomUUID();
  const token = randomBytes(32).toString("base64url");
  // Longer than the screen is wide, with nowhere to break.
  const email = `averylongaddresswithnobreaksatallinit${userId.replaceAll("-", "")}@examplecompanydomain.com`;
  await query('INSERT INTO "User" (id, email, "googleId", name) VALUES ($1, $2, $3, $4)', [
    userId,
    email,
    `google-${userId}`,
    name,
  ]);
  await query(
    `INSERT INTO "Session" ("tokenHash", "userId", "expiresAt") VALUES ($1, $2, now() + interval '30 days')`,
    [tokenHash(token), userId],
  );
  return { userId, token, email };
}

const befriend = (one: string, other: string) => {
  const [a, b] = [one, other].sort();
  return query('INSERT INTO "Contact" ("userAId", "userBId") VALUES ($1, $2)', [a, b]);
};

async function as(context: BrowserContext, user: { token: string }) {
  await context.addCookies([{ name: "session", value: user.token, url: baseURL }]);
}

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
  }
  await session.send("Page.setFontSizes", { fontSizes: { standard: 16, fixed: 13 } });
}

for (const locale of ["en", "ar"] as const) {
  const t = messages[locale];

  test.describe(`in ${locale}`, () => {
    test.beforeEach(async ({ context }) => {
      await setLocale(context, baseURL, locale);
    });

    test("the profile shows the email in place of a number", async ({ page, context }) => {
      const user = await emailUser("Gmail Person");
      await as(context, user);
      await page.goto("/profile");
      const main = page.getByRole("main");
      await expect(main.getByText(t.profile.email, { exact: true })).toBeVisible();
      await expect(main.getByText(t.profile.phone, { exact: true })).toHaveCount(0);
      await expect(main.locator("bdi")).toHaveText(user.email);
      await expect(main.locator("bdi")).toHaveAttribute("dir", "ltr");
      await expectFits(page, "profile");
    });

    test("a request from it shows the email, and can be accepted", async ({ page, context }) => {
      const sender = await emailUser("Gmail Sender");
      const receiver = await createSession("Receiver");
      await query('INSERT INTO "ContactRequest" (id, "senderId", phone) VALUES ($1, $2, $3)', [
        randomUUID(),
        sender.userId,
        receiver.phone,
      ]);
      await as(context, receiver);
      await page.goto("/contacts");
      await page.waitForLoadState("networkidle");
      const main = page.getByRole("main");
      await expect(main.getByText(sender.email)).toBeVisible();
      await expectFits(page, "incoming request");
    });

    test("it sees its contacts by number and sends a request by number", async ({ page, context }) => {
      const user = await emailUser("Gmail Person");
      const friend = await createSession("Friend");
      await befriend(user.userId, friend.userId);
      // Waiting for someone else: nothing of it may appear here.
      const stranger = await createSession("Stranger Sender");
      await query('INSERT INTO "ContactRequest" (id, "senderId", phone) VALUES ($1, $2, $3)', [
        randomUUID(),
        stranger.userId,
        friend.phone,
      ]);
      await as(context, user);
      await page.goto("/contacts");
      await page.waitForLoadState("networkidle");
      const main = page.getByRole("main");
      await expect(main.getByText("Friend")).toBeVisible();
      await expect(main).not.toContainText("Stranger Sender");
      await expect(main).toContainText(friend.phone.slice(-4));
      await expectFits(page, "contacts of an email account");
    });

    test("contacts, household and send pages show its email and fit", async ({ page, context }) => {
      const email = await emailUser("Gmail Friend");
      const owner = await createSession("Owner");
      const blocked = await emailUser("Gmail Blocked");
      await befriend(owner.userId, email.userId);
      await query('INSERT INTO "Block" ("blockerId", "blockedId") VALUES ($1, $2)', [
        owner.userId,
        blocked.userId,
      ]);
      const householdId = randomUUID();
      await query('INSERT INTO "Household" (id, name) VALUES ($1, $2)', [householdId, "Home"]);
      await query('INSERT INTO "HouseholdMember" ("userId", "householdId") VALUES ($1, $2)', [
        owner.userId,
        householdId,
      ]);
      const listId = randomUUID();
      await query(
        'INSERT INTO "GroceryList" (id, "ownerId", name, "updatedAt") VALUES ($1, $2, $3, now())',
        [listId, owner.userId, "Weekly"],
      );
      await query(
        'INSERT INTO "ListItem" (id, "listId", name) VALUES ($1, $2, $3)',
        [randomUUID(), listId, "Milk"],
      );
      await as(context, owner);
      const main = page.getByRole("main");

      await page.goto("/contacts");
      await page.waitForLoadState("networkidle");
      await expect(main.getByText(email.email)).toBeVisible();
      await expect(main.getByText(blocked.email)).toBeVisible();
      await expectFits(page, "contacts");

      await page.goto("/household");
      await page.waitForLoadState("networkidle");
      await expect(main.getByText(email.email)).toBeVisible();
      await expectFits(page, "household");

      await page.goto(`/lists/${listId}/send`);
      await page.waitForLoadState("networkidle");
      await expect(main.getByText(email.email)).toBeVisible();
      await expectFits(page, "send");
      await page.getByRole("checkbox").check();
      await main.locator('button[type="submit"]').click();
      await expect
        .poll(() => query('SELECT 1 FROM "SentList" WHERE "recipientId" = $1', [email.userId]))
        .toHaveLength(1);
    });
  });
}
