import { expect, test } from "@playwright/test";
import { attachConsoleLogger } from "../helpers/consoleLog";

/**
 * Smoke test: proves the whole client-side stack boots in the prod build —
 * the pipeline worker spawns, pdfjs + its data dirs + wasm load, and the
 * decompiler finds the naive stamp's payload.
 */
test("decompile: sample watermark payload is found", async ({ page }) => {
  attachConsoleLogger(page);

  await page.goto("/");

  // Deobfuscate is the default tab — its dropzone carries this title.
  const dropzone = page.locator('div[role="button"]', {
    hasText: "Drop a PDF to decompile it",
  });
  await dropzone
    .locator('input[type="file"]')
    .setInputFiles("public/sample-watermarked.pdf");

  // Generous timeout: cold-boots the worker, pdfjs, wasm in the browser.
  await expect(page.getByText("analysis complete")).toBeVisible({ timeout: 120_000 });

  // At least one finding/feed item surfaces the payload strings.
  await expect(
    page.getByText(/jane\.doe@example\.com|Jane Doe/).first(),
  ).toBeVisible();
});
