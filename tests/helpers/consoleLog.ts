import type { Page } from "@playwright/test";

/**
 * Surface browser-side failures in the Node log. The pipeline runs in a web
 * worker — when it breaks, the only evidence is a console error, a failed
 * request (wasm / pdfjs data-dir 404), or an unhandled pageerror.
 */
export function attachConsoleLogger(page: Page): void {
  page.on("console", (msg) => {
    if (msg.type() === "error" || msg.type() === "warning") {
      console.log(`[browser:${msg.type()}]`, msg.text());
    }
  });
  page.on("pageerror", (err) => console.log("[pageerror]", err.message));
  page.on("requestfailed", (req) =>
    console.log("[requestfailed]", req.url(), req.failure()?.errorText ?? ""),
  );
  page.on("response", (res) => {
    if (res.status() >= 400) console.log(`[http ${res.status()}]`, res.url());
  });
}
