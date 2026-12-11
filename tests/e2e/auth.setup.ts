import { expect, test as setup } from "@playwright/test";

// Set (or generated) by playwright.config.ts.
const username = process.env.AUTH_USERNAME!;
const password = process.env.AUTH_PASSWORD!;

setup("authenticate via the login form", async ({ page }) => {
  await page.goto("/login");
  await page.locator('input[autocomplete="username"]').fill(username);
  await page.locator('input[autocomplete="current-password"]').fill(password);
  await page.getByRole("button", { name: "enter the lab" }).click();

  // Successful login router.replace()s to the gated home page.
  await page.waitForURL((url) => url.pathname === "/");
  await expect(page.getByText("watermark reverse-engineering lab")).toBeVisible();

  await page.context().storageState({ path: ".auth/user.json" });
});
