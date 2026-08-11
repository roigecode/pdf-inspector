import type { NextConfig } from "next";

// All PDF computation runs client-side (web worker) — no serverExternalPackages,
// no outputFileTracingIncludes, no upload body-size overrides remain.
const nextConfig: NextConfig = {
  // e2e drives the dev server over 127.0.0.1 while Next binds localhost —
  // without this, dev blocks the page's own HMR resources as cross-origin.
  allowedDevOrigins: ["127.0.0.1"],
};

export default nextConfig;
