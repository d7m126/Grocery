import { createHash, createHmac, randomBytes, randomInt, randomUUID } from "node:crypto";
import type { BrowserContext, Page } from "@playwright/test";
import { Client, type QueryResultRow } from "pg";

export type Locale = "en" | "ar";

// The same value as in playwright.config.ts.
const AUTH_SECRET = "test-only-secret-not-for-real-use-0123456789";

// Saudi mobile prefixes under which any 7 digits make a valid number.
const MOBILE_PREFIXES = ["50", "53", "54", "55", "56", "58", "59"];

/** A made-up but valid Saudi mobile number, so that tests do not share rows. */
export const randomPhone = () =>
  `+966${MOBILE_PREFIXES[randomInt(MOBILE_PREFIXES.length)]}${String(randomInt(10_000_000)).padStart(7, "0")}`;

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
  // The test database is kept between runs, so a number can be taken already.
  let phone: string;
  let inserted: unknown[];
  do {
    phone = randomPhone();
    inserted = await query(
      'INSERT INTO "User" (id, phone, name) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING id',
      [userId, phone, name],
    );
  } while (inserted.length === 0);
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

/** Saves the language choice, as the language switch would. */
export async function setLocale(context: BrowserContext, baseURL: string, locale: string) {
  await context.addCookies([{ name: "locale", value: locale, url: baseURL }]);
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
