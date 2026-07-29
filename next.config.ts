import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // pdfjs-dist and @napi-rs/canvas must stay external so their native/wasm
  // assets resolve from node_modules at runtime (Vercel serverless included).
  serverExternalPackages: ["pdfjs-dist", "@napi-rs/canvas", "pdf-lib"],
  outputFileTracingIncludes: {
    "/api/**": [
      "./node_modules/pdfjs-dist/standard_fonts/**/*",
      "./node_modules/pdfjs-dist/cmaps/**/*",
    ],
  },
  experimental: {
    // The auth proxy buffers request bodies — the 10MB default truncates
    // book-sized PDFs mid-upload and FormData parsing 500s on the boundary.
    proxyClientMaxBodySize: "100mb",
  },
};

export default nextConfig;
