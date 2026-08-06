import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // pdfjs-dist and @napi-rs/canvas must stay external so their native/wasm
  // assets resolve from node_modules at runtime (Vercel serverless included).
  serverExternalPackages: ["pdfjs-dist", "@napi-rs/canvas", "pdf-lib", "sharp"],
  outputFileTracingIncludes: {
    "/api/**": [
      "./node_modules/pdfjs-dist/standard_fonts/**/*",
      "./node_modules/pdfjs-dist/cmaps/**/*",
      "./node_modules/pdfjs-dist/iccs/**/*",
      "./node_modules/pdfjs-dist/wasm/**/*",
      // the fake worker is imported dynamically at runtime — the tracer
      // misses it, so ship it explicitly (Vercel: Cannot find module
      // pdf.worker.mjs otherwise)
      "./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs",
      "./node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs",
      "./assets/fonts/**/*",
    ],
  },
  experimental: {
    // The auth proxy buffers request bodies — the 10MB default truncates
    // book-sized PDFs mid-upload and FormData parsing 500s on the boundary.
    proxyClientMaxBodySize: "100mb",
  },
};

export default nextConfig;
