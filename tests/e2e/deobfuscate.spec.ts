import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { attachConsoleLogger } from "../helpers/consoleLog";
import { extractText, pickReferenceSentence } from "../helpers/inspectPdf";

test("deobfuscate: removal produces a clean, valid PDF", async ({ page }) => {
  attachConsoleLogger(page);

  await page.goto("/");
  const dropzone = page.locator('div[role="button"]', {
    hasText: "Drop a PDF to decompile it",
  });
  await dropzone
    .locator('input[type="file"]')
    .setInputFiles("public/sample-watermarked.pdf");
  await expect(page.getByText("analysis complete")).toBeVisible({ timeout: 120_000 });

  // Select EVERY finding, not just the defaults — medium-confidence payloads
  // (e.g. the name, as opposed to the certain email) are opt-in only.
  const removalSection = page.getByText("removal attack", { exact: true }).locator("..");
  for (const box of await removalSection.locator('input[type="checkbox"]').all()) {
    if (!(await box.isChecked())) await box.check();
  }

  await page.getByRole("button", { name: "Remove watermarks" }).click();
  await expect(page.getByText("clean version ready")).toBeVisible({ timeout: 120_000 });

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download clean PDF" }).click();
  const download = await downloadPromise;
  const outPath = path.join(os.tmpdir(), `e2e-clean-${Date.now()}.pdf`);
  await download.saveAs(outPath);

  // --- Node-side assertions on the downloaded bytes -------------------------
  const cleaned = new Uint8Array(readFileSync(outPath));

  // 1. pdf-lib loads it without error.
  const doc = await PDFDocument.load(cleaned);
  expect(doc.getPageCount()).toBeGreaterThan(0);

  // 2. The watermark payloads are gone…
  const cleanedText = await extractText(cleaned);
  expect(cleanedText).not.toContain("jane.doe@example.com");
  expect(cleanedText).not.toContain("Jane Doe");

  // 3. …while the original body text survives. The reference sentence is
  // picked from the original's own extraction — never hardcoded.
  const original = new Uint8Array(readFileSync("public/test_document_original.pdf"));
  const originalText = await extractText(original);
  expect(cleanedText).toContain(pickReferenceSentence(originalText));
});
