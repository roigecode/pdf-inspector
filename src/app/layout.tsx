import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const title = "PDF Inspector";
const description = "Trace a watermark from the page to its bytes and remove it. Add a watermark that's harder to remove and test it in your browser.";
const host = process.env.VERCEL_PROJECT_PRODUCTION_URL ?? process.env.VERCEL_URL;
const metadataBase = new URL(process.env.SITE_URL || (host ? `https://${host}` : "http://localhost:3000"));
const image = {
  url: new URL("/social-preview.png", metadataBase),
  type: "image/png",
  width: 1280,
  height: 640,
  alt: "Exploded PDF with the DRAFT bytes highlighted. Remove points to a clean copy of the page. Add points back to the stamped copy.",
};

export const metadata: Metadata = {
  metadataBase, title, description,
  openGraph: { type: "website", siteName: title, title, description, url: metadataBase, images: [image] },
  twitter: { card: "summary_large_image", title, description, images: [image] },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <head>
        {/* Runs before paint so the persisted theme applies without a flash. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `try{document.documentElement.dataset.theme=localStorage.getItem("theme")||"dark"}catch{}`,
          }}
        />
      </head>
      <body className="min-h-full bg-(--bg) text-(--text)">{children}</body>
    </html>
  );
}
