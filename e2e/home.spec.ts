import { expect, test } from "@playwright/test";

import { setLocale, signIn } from "./helpers";

test("home page shows the lists on a phone screen", async ({ page, context, baseURL }) => {
  await setLocale(context, baseURL!, "en");
  await signIn(context, baseURL!);

  const response = await page.goto("/");

  expect(response?.status()).toBe(200);
  await expect(page).toHaveTitle("Grocery");
  await expect(page.getByRole("heading", { level: 1, name: "Lists" })).toBeVisible();
  // The app's name and the language switch are for signed-out visitors.
  await expect(page.getByRole("banner")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "العربية" })).toHaveCount(0);
  await context.clearCookies({ name: "session" });
  await page.goto("/sign-in");
  await expect(page.getByRole("banner").getByText("Grocery")).toBeVisible();
  await expect(page.getByRole("banner").getByRole("button", { name: "العربية" })).toBeVisible();
});

test("health endpoint reports the database is reachable", async ({ request }) => {
  const response = await request.get("/api/health");

  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ status: "ok" });
  expect(response.headers()["cache-control"]).toBe("no-store");
});
