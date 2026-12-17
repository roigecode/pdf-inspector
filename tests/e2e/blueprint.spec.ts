import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { PDFDocument, PDFName, PDFDict } from "pdf-lib";
import { createCanvas, loadPdfjs, openDocument } from "../helpers/pdfjsNode";
import { extractText } from "../helpers/inspectPdf";

async function pixels(bytes: Uint8Array) {
  const { doc, close } = await openDocument(await loadPdfjs(), bytes);
  try {
    const page = await doc.getPage(1);
    const viewport = page.getViewport({ scale: 2 });
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    const ctx = canvas.getContext("2d");
    await page.render({ canvasContext: ctx, viewport }).promise;
    return Buffer.from(ctx.getImageData(0, 0, canvas.width, canvas.height).data);
  } finally {
    await close();
  }
}

async function download(page: Page, name: string) {
  const ready = page.waitForEvent("download");
  await page.getByRole("button", {name}).click();
  return new Uint8Array(readFileSync(await (await ready).path()));
}

async function remove(page: Page, bytes: Uint8Array, kind: string) {
  await page.locator('input[type=file]').setInputFiles({
    name: "proof.pdf", mimeType: "application/pdf", buffer: Buffer.from(bytes),
  });
  await expect(page.getByText("analysis complete")).toBeVisible();
  const section = page.getByText("removal attack", {exact: true}).locator("..");
  const choice = section.locator("label").filter({hasText: kind}).getByRole("checkbox");
  await expect(choice).toBeChecked();
  for (const box of await section.getByRole("checkbox").all()) await box.uncheck();
  await choice.check();
  await page.getByRole("button", {name: "Remove watermarks"}).click();
  return download(page, "Download clean PDF");
}

async function artifactFixture(mark: boolean) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 400]);
  page.drawText("Body text", { x: 25, y: 170 });
  const resources = page.node.Resources()!;
  resources.set(PDFName.of("Properties"), doc.context.obj({
    Mark: { Type: "Pagination", Subtype: "Watermark" },
  }));
  const stream = (s: string) => page.node.addContentStream(doc.context.register(doc.context.flateStream(s)));
  stream(`% /Artifact << /Type /Pagination /Subtype /Watermark >> BDC
    /Artifact << /Type /Pagination /Subtype /Header >> BDC
    q 0.2 g 0 380 300 10 re f Q EMC`);
  if (mark) {
    stream(`/Artifact << /Type /Pagination /BBox [0 0 300 400] /Subtype /Watermark >> BDC
      q /Span BMC 0.4 g 0 0 m 300 300 l 300 320 l 0 20 l f EMC Q EMC`);
    stream("/Artifact /Mark BDC q 0.2 g 25 50 50 20 re f Q EMC");
  }
  stream("q 0.2 g 0 10 300 10 re f Q");
  return doc.save();
}

test("tagged path artwork removes both property forms and preserves the header and body", async ({ page }) => {
  const original = await artifactFixture(false);
  const marked = await artifactFixture(true);
  await page.goto("/");
  const cleaned = await remove(page, marked, "artifact");
  const expected = await pixels(original);
  expect((await pixels(marked)).equals(expected)).toBe(false);
  expect((await pixels(cleaned)).equals(expected)).toBe(true);
  expect(await extractText(cleaned)).toBe("Body text");
});

test("vector profile round trip preserves every original stream and removes attribution", async ({ page }) => {
  const original = await artifactFixture(false);
  await page.goto("/");
  await page.getByRole("button", { name: "Obfuscate", exact: true }).click();
  await page.locator("input[type=file]").setInputFiles({
    name: "multi-stream.pdf", mimeType: "application/pdf", buffer: Buffer.from(original),
  });
  await page.getByText("Balanced — vector integrated").click();
  await page.getByPlaceholder(/^watermark line 1/).fill("Private edition");
  await page.getByPlaceholder(/recipient id/).fill("reader-314");
  await page.getByRole("button", {name: "Embed watermark"}).click();
  const marked = await download(page, "Download watermarked PDF");
  await page.getByRole("button", {name: "Map", exact: true}).click();
  await page.getByRole("button", {name: "File index"}).click();
  await expect(page.getByText(/WatermarkID/).first()).toBeVisible();
  await page.getByRole("button", { name: "Deobfuscate", exact: true }).click();
  const cleaned = await remove(page, marked, "vector-profile");
  const expected = await pixels(original);
  expect((await pixels(marked)).equals(expected)).toBe(false);
  expect((await pixels(cleaned)).equals(expected)).toBe(true);
  expect(await extractText(cleaned)).toBe(await extractText(original));
  const doc = await PDFDocument.load(cleaned, {updateMetadata: false});
  expect(doc.context.lookup(doc.context.trailerInfo.Info, PDFDict).has(PDFName.of("WatermarkID"))).toBe(false);
});

test("layer selection distinguishes decoded operators from the raw header", async ({ page }) => {
  await page.goto("/");
  const inspect = page.getByRole("button", { name: "Inspect layer bytes" });
  await inspect.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText(/Decoded stream/)).toBeVisible();
  await expect(dialog.locator("mark").first()).toHaveText("28");
  await dialog.getByRole("button", {name: "File index"}).click();
  await expect(dialog.locator("code").first()).toContainText("25 50 44 46 2D");
  await page.keyboard.press("Escape");
  await page.getByRole("button", {name: "Resources", exact: true}).click();
  await expect(inspect).toContainText("Helvetica");
  await page.getByRole("slider", {name: /Separation/}).press("Home");
  await expect(page.getByRole("slider")).toHaveValue("0");
  await page.getByRole("button", {name: "Reset view"}).click();
  await expect(page.getByRole("slider")).toHaveValue("90");
});

test("step 06 uses the clean report bytes and removal preserves the report", async ({page}) => {
  const clean = new Uint8Array(readFileSync("public/print-run.pdf"));
  const draft = new Uint8Array(readFileSync("public/print-run-draft.pdf"));
  await page.goto("/");
  const button = (name: string) => page.getByRole("button", {name, exact: true});
  await button("View Clean PDF").press("Enter");
  await button("Inspect layer bytes").click();
  const dialog = page.getByRole("dialog");
  const firstRow = dialog.locator("code").first();
  const trailerRow = (file: Uint8Array) => [...file.subarray(-256, -240)].map(b => b.toString(16).padStart(2,"0")).join(" ").toUpperCase();
  await expect(firstRow).toHaveText(trailerRow(clean));
  await dialog.getByRole("button", {name:"Marked PDF"}).click();
  await expect(firstRow).toHaveText(trailerRow(draft));
  await page.keyboard.press("Escape");
  await button("Load sample file").click();
  await button("Remove watermarks").click();
  const output = await download(page, "Download clean PDF");
  expect(await extractText(draft)).toContain("DRAFT");
  expect(await extractText(output)).toEqual(await extractText(clean));
  expect((await pixels(output)).equals(await pixels(clean))).toBe(true);
  await button("map").click();
  await button("View Edited PDF").press("Space");
  await button("Inspect layer bytes").click();
  await expect(firstRow).toHaveText(trailerRow(output));
});
