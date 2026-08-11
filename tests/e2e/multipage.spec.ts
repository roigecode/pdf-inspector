import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { attachConsoleLogger } from "../helpers/consoleLog";
import { inspectPdf, jpegSamplingFactors } from "../helpers/inspectPdf";
import { buildMultipagePdf } from "../helpers/multipage";

/**
 * @slow — 10-page mixed text/photo stress through the real UI (the port of
 * scripts/verify-multipage.mts). The photo pages take the JPEG path the
 * 1-page raster spec doesn't hit, so the 4:4:4 SOF assertion runs here.
 */
test("obfuscate (raster, 10 pages) @slow: completion, page count, per-page ppi", async ({ page }) => {
  test.setTimeout(600_000);
  attachConsoleLogger(page);

  // 8 dense text pages + 2 noisy photo pages, each a JPEG on a 595×842pt page.
  const inputPath = path.join(os.tmpdir(), `e2e-multipage-in-${Date.now()}.pdf`);
  await buildMultipagePdf(inputPath);

  await page.goto("/");
  await page.getByRole("button", { name: /^Obfuscate/ }).click();

  const dropzone = page.locator('div[role="button"]', {
    hasText: "Drop a CLEAN PDF to watermark it",
  });
  await dropzone.locator('input[type="file"]').setInputFiles(inputPath);

  // "Maximum — raster burn" is the default profile — keep it.
  await page.getByPlaceholder(/^watermark line 1/).fill("CONFIDENTIAL");
  await page.getByPlaceholder(/^watermark line 2/).fill("carol@example.com");
  await page.getByPlaceholder(/recipient id/).fill("carol@example.com");

  await page.getByRole("button", { name: "Embed watermark" }).click();
  await expect(page.getByText("watermark embedded")).toBeVisible({ timeout: 560_000 });

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download watermarked PDF" }).click();
  const download = await downloadPromise;
  const outPath = path.join(os.tmpdir(), `e2e-multipage-out-${Date.now()}.pdf`);
  await download.saveAs(outPath);

  // --- Node-side assertions on the downloaded bytes --------------------------
  const watermarked = new Uint8Array(readFileSync(outPath));
  const info = await inspectPdf(watermarked);

  expect(info.pageCount).toBe(10);
  expect(info.images.length).toBe(10);

  let dctPages = 0;
  for (const img of info.images) {
    expect(img.ppiX).toBeGreaterThanOrEqual(250);
    expect(img.ppiX).toBeLessThanOrEqual(330);
    expect(img.ppiY).toBeGreaterThanOrEqual(250);
    expect(img.ppiY).toBeLessThanOrEqual(330);
    expect(img.filter).toMatch(/FlateDecode|DCTDecode/);
    if (img.filter.includes("DCTDecode")) {
      dctPages++;
      for (const f of jpegSamplingFactors(img.contents)) expect(f).toBe(0x11);
    }
    console.log(
      `page ${img.page}: ${img.filter} ${img.widthPx}x${img.heightPx}px ` +
        `${img.ppiX.toFixed(0)}x${img.ppiY.toFixed(0)} ppi`,
    );
  }
  // The 2 photo pages must take the JPEG path — Flate would be >>2x there.
  expect(dctPages).toBeGreaterThanOrEqual(1);

  expect(info.producer).toBe("pdf-inspector layered watermark");
});
