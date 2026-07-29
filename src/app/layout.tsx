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

const DESCRIPTION =
  "A PDF watermark reverse-engineering lab — decompile, remove, re-embed.";

// og/twitter images come from the opengraph-image.tsx file convention.
export const metadata: Metadata = {
  title: "pdf-inspector",
  description: DESCRIPTION,
  openGraph: {
    type: "website",
    siteName: "pdf-inspector",
    title: "pdf-inspector",
    description: DESCRIPTION,
  },
  twitter: { card: "summary_large_image", title: "pdf-inspector", description: DESCRIPTION },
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
