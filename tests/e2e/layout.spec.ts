import { expect, test, type Page } from "@playwright/test";
import { PDFDocument } from "pdf-lib";

async function checkLayout(page: Page, state: string) {
  const map = page.locator(".assembly:visible");
  if (await map.count()) {
    await expect(map.locator("image.page-ink")).toHaveCount(await map.locator(".plane").count() === 6 ? 2 : 1);
  }
  for (const canvas of await page.locator("figure canvas:visible").all()) {
    await expect.poll(() => canvas.evaluate(el => el.clientWidth)).toBeGreaterThan(0);
  }
  if (["compare", "cleaned", "config", "result"].includes(state)) {
    await page.locator(".workbench:visible figure canvas").first().waitFor();
  }
  const overflow = await page.evaluate(() => {
    const errors = [];
    for (const el of document.querySelectorAll<HTMLElement>("body, .lab, .lab main, .workbench, .workbench > *, .file-bar, .map-dock, .file-actions, .masthead, .spacing, .map-top, .map-caption, dialog[open], .workbench aside > div, .layer-readout")) {
      if (el.clientWidth && el.scrollWidth > el.clientWidth + 1) {
        errors.push([el.className, el.clientWidth, el.scrollWidth]);
      }
    }
    for (const svg of document.querySelectorAll(".assembly")) {
      const bounds = svg.getBoundingClientRect();
      if (!bounds.width) continue;
      for (const item of svg.querySelectorAll(".direction text, .leader text")) {
        const box = item.getBoundingClientRect();
        if (box.left < bounds.left || box.right > bounds.right || box.top < bounds.top || box.bottom > bounds.bottom) {
          errors.push(["clipped", item.textContent]);
        }
      }
    }
    for (const group of document.querySelectorAll<SVGGElement>(".leader [role=button]")) {
      const diamond = group.querySelector("path")?.getBoundingClientRect();
      const badge = group.querySelectorAll("rect")[1]?.getBoundingClientRect();
      if (!diamond?.width || !badge) continue;
      if (Math.abs((diamond.top+diamond.bottom-badge.top-badge.bottom)/2)>0.5 || diamond.right >= badge.left) {
        errors.push(["misaligned", group.getAttribute("aria-label")]);
      }
    }
    return errors;
  });
  expect.soft(overflow, state).toEqual([]);
  if (process.env.PDF_SCREENSHOTS) {
    await page.mouse.move(0, 0);
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity).map(a => a.finished.catch(() => {})));
    });
    await page.screenshot({path: `${process.env.PDF_SCREENSHOTS}/${page.viewportSize()?.width}-${state}.png`, animations:"disabled"});
  }
}

for (const [width, height] of [[320,568], [390,844], [768,1024], [1024,768], [1366,768], [1440,900], [1920,1080]]) {
  test(`layout at ${width} × ${height}`, async ({page}) => {
    await page.setViewportSize({width, height});
    if (process.env.PDF_SCREENSHOTS) await page.emulateMedia({reducedMotion: "reduce"});
    const errors: string[] = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.goto("/");
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await expect(page.locator("image.page-ink:visible")).toHaveCount(2);
    await checkLayout(page, "sample");
    await button("View Clean PDF").click();
    await expect(button("Inspect layer bytes")).toContainText("06 / Clean PDF");
    await checkLayout(page, "cleanMap");
    await button("View Marked PDF").click();
    await expect(button("Inspect layer bytes")).toContainText("05 / Marked PDF");
    await checkLayout(page, "markedMap");
    await button("Content stream").click();
    await button("Field guide").click();
    await checkLayout(page, "guide");
    await button("Close field guide").click();
    await button("Inspect layer bytes").click();
    await checkLayout(page, "bytes");
    const dialog = page.getByRole("dialog");
    for (const layer of ["File index", "Page tree", "Resources", "Marked PDF", "Clean PDF"]) {
      await dialog.getByRole("button", { name:layer, exact:true }).click();
      await checkLayout(page, "hex" + layer.replace(" ", ""));
    }
    await button("Close hex inspector").click();
    await button("Load sample file").click();
    await expect(page.getByText("analysis complete")).toBeVisible();
    await expect(page.locator("image.page-ink:visible")).toHaveCount(2);
    await checkLayout(page, "analysis");
    await button("original").click();
    await page.locator("figure canvas").first().waitFor();
    await checkLayout(page, "page");
    await button("Remove watermarks").click();
    await button("⬇ Download clean PDF").waitFor();
    await checkLayout(page, "compare");
    await button("cleaned").click();
    await checkLayout(page, "cleaned");
    await button("map").click();
    await button("Edited PDF").click();
    await checkLayout(page, "editedMap");
    await button("Obfuscate").click();
    await button("Clean PDF").waitFor();
    await checkLayout(page, "addMap");
    await button("Load sample file").click();
    await checkLayout(page, "config");
    await page.getByText("Balanced — vector integrated").click();
    await page.getByPlaceholder(/^watermark line 1/).fill("Provisional");
    await checkLayout(page, "vector");
    await button("Embed watermark").click();
    await button("⬇ Download watermarked PDF").waitFor();
    await checkLayout(page, "result");
    await button("Map").click();
    await expect(page.locator("image.page-ink:visible")).toHaveCount(2);
    await checkLayout(page, "embedded");
    await button("Source PDF").click();
    await checkLayout(page, "outputMap");
    await button("Switch to light theme").click();
    await checkLayout(page, "light");
    await button("Deobfuscate").click();
    await button("+ new file").click();
    await expect(page.locator("image.page-ink:visible")).toHaveCount(2);
    await checkLayout(page, "lightSample");
    expect(errors).toEqual([]);
  });
}

test("page selection updates the mapped contents for a long file name", async ({page}) => {
  const doc = await PDFDocument.create();
  doc.addPage().drawText("Introduction");
  doc.addPage().drawText("DRAFT");
  await page.setViewportSize({width: 375, height: 760});
  await page.goto("/");
  await page.locator("input[type=file]").setInputFiles({
    name: "very-long-name-".repeat(12)+".pdf", mimeType: "application/pdf", buffer: Buffer.from(await doc.save()),
  });
  await page.getByRole("button", {name: "Next page"}).click();
  await expect(page.getByRole("button", {name:"Inspect layer bytes"})).toContainText("DRAFT");
  await checkLayout(page, "secondPage");
});
