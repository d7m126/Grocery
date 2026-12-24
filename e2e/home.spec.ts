import { expect, test } from "@playwright/test";

test("home page shows Grocery on a phone screen", async ({ page }) => {
  const response = await page.goto("/");

  expect(response?.status()).toBe(200);
  await expect(page).toHaveTitle("Grocery");
  await expect(page.getByRole("heading", { level: 1, name: "Grocery" })).toBeVisible();
});

test("health endpoint reports the database is reachable", async ({ request }) => {
  const response = await request.get("/api/health");

  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ status: "ok" });
  expect(response.headers()["cache-control"]).toBe("no-store");
});
