import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { attachConsoleLogger } from "../helpers/consoleLog";
import { inspectPdf, jpegSamplingFactors } from "../helpers/inspectPdf";

test("obfuscate (raster): battery survives, pixels are 300dpi 4:4:4", async ({ page }) => {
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

  // "Maximum — raster burn" is the default profile — keep it.
  await page.getByPlaceholder(/^watermark line 1/).fill("CONFIDENTIAL");
  await page.getByPlaceholder(/^watermark line 2/).fill("ada@example.com");
  await page.getByPlaceholder(/recipient id/).fill("ada@example.com");

  await page.getByRole("button", { name: "Embed watermark" }).click();
  await expect(page.getByText("watermark embedded")).toBeVisible({ timeout: 280_000 });

  // --- the app's own in-browser attack battery IS the robustness assertion --
  const survived = await page.getByText("survived all self-attacks").isVisible();
  if (!survived) {
    const summaryBox = page.getByText("self-attack summary").locator("..");
    const outcomes = (await summaryBox.locator("span.rounded.border").allTextContents()).map((s) =>
      s.trim(),
    );
    expect(outcomes.length).toBeGreaterThan(0);
    for (const outcome of outcomes) {
      expect(["verified", "resisted"]).toContain(outcome);
    }
  }

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download watermarked PDF" }).click();
  const download = await downloadPromise;
  const outPath = path.join(os.tmpdir(), `e2e-raster-${Date.now()}.pdf`);
  await download.saveAs(outPath);

  // --- Node-side assertions on the downloaded bytes --------------------------
  const watermarked = new Uint8Array(readFileSync(outPath));
  const original = new Uint8Array(readFileSync("public/test_document_original.pdf"));
  const info = await inspectPdf(watermarked);
  const origInfo = await inspectPdf(original);

  // Page count preserved.
  expect(info.pageCount).toBe(origInfo.pageCount);

  // One full-page image per page, re-rendered at ~300 DPI, lossless Flate or
  // JPEG 4:4:4 (never 4:2:0) per page.
  expect(info.images.length).toBe(info.pageCount);
  for (const img of info.images) {
    expect(img.ppiX).toBeGreaterThanOrEqual(250);
    expect(img.ppiX).toBeLessThanOrEqual(330);
    expect(img.ppiY).toBeGreaterThanOrEqual(250);
    expect(img.ppiY).toBeLessThanOrEqual(330);
    expect(img.filter).toMatch(/FlateDecode|DCTDecode/);
    if (img.filter.includes("DCTDecode")) {
      const factors = jpegSamplingFactors(img.contents);
      expect(factors.length).toBeGreaterThan(0);
      for (const f of factors) expect(f).toBe(0x11); // 4:4:4 — no chroma subsampling
    }
  }

  expect(info.producer).toBe("pdf-inspector layered watermark");
});
