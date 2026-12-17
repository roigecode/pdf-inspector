import { expect, test, type Page } from "@playwright/test";
import { PDFDocument } from "pdf-lib";

async function checkLayout(page: Page, state: string) {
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
    await page.screenshot({path: `${process.env.PDF_SCREENSHOTS}/${page.viewportSize()?.width}-${state}.png`, animations:"disabled"});
  }
}

for (const [width, height] of [[320,568], [390,844], [768,1024], [1024,768], [1440,900]]) {
  test(`layout at ${width} × ${height}`, async ({page}) => {
    await page.setViewportSize({width, height});
    const errors: string[] = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.goto("/");
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await page.locator("image.page-ink").waitFor();
    await checkLayout(page, "sample");
    await button("Field guide").click();
    await checkLayout(page, "guide");
    await button("Close field guide").click();
    await button("Inspect layer bytes").click();
    await checkLayout(page, "bytes");
    await button("Close hex inspector").click();
    await button("Load sample file").click();
    await expect(page.getByText("analysis complete")).toBeVisible();
    await page.locator("image.page-ink").waitFor();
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
    await button("Obfuscate").click();
    await button("Load sample file").click();
    await checkLayout(page, "config");
    await page.getByText("Balanced — vector integrated").click();
    await page.getByPlaceholder(/^watermark line 1/).fill("Provisional");
    await button("Embed watermark").click();
    await button("⬇ Download watermarked PDF").waitFor();
    await checkLayout(page, "result");
    await button("Map").click();
    await page.locator("image.page-ink:visible").waitFor();
    await checkLayout(page, "outputMap");
    await button("Switch to light theme").click();
    await checkLayout(page, "light");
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
