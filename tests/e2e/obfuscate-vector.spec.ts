import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { attachConsoleLogger } from "../helpers/consoleLog";
import { extractText, inspectPdf, pickReferenceSentence } from "../helpers/inspectPdf";

test("obfuscate (vector): text stays selectable, metadata stamped", async ({ page }) => {
  test.setTimeout(300_000);
  attachConsoleLogger(page);

  await page.goto("/");
  await page.getByRole("button", { name: /^Obfuscate/ }).click();

  const dropzone = page.locator('div[role="button"]', {
    hasText: "Drop a CLEAN PDF to watermark it",
  });
  await dropzone
    .locator('input[type="file"]')
    .setInputFiles("public/test_document_original.pdf");

  // Switch off the raster default onto "Balanced — vector integrated".
  await page.getByText("Balanced — vector integrated").click();

  await page.getByPlaceholder(/^watermark line 1/).fill("CONFIDENTIAL");
  await page.getByPlaceholder(/^watermark line 2/).fill("ada@example.com");
  await page.getByPlaceholder(/recipient id/).fill("ada@example.com");

  await page.getByRole("button", { name: "Embed watermark" }).click();
  await expect(page.getByText("watermark embedded")).toBeVisible({ timeout: 280_000 });

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download watermarked PDF" }).click();
  const download = await downloadPromise;
  const outPath = path.join(os.tmpdir(), `e2e-vector-${Date.now()}.pdf`);
  await download.saveAs(outPath);

  // --- Node-side assertions on the downloaded bytes --------------------------
  const watermarked = new Uint8Array(readFileSync(outPath));
  const original = new Uint8Array(readFileSync("public/test_document_original.pdf"));
  const info = await inspectPdf(watermarked);
  const origInfo = await inspectPdf(original);

  // Page count preserved.
  expect(info.pageCount).toBe(origInfo.pageCount);

  // The vector path keeps text selectable: the original body text is still
  // extractable from the watermarked output.
  const watermarkedText = await extractText(watermarked);
  const originalText = await extractText(original);
  expect(watermarkedText).toContain(pickReferenceSentence(originalText));

  expect(info.producer).toBe("pdf-inspector layered watermark");
});
