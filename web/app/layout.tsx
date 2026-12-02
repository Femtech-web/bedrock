import type { Metadata, Viewport } from "next";
import { Archivo, IBM_Plex_Mono, Newsreader, Schibsted_Grotesk } from "next/font/google";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import "./globals.css";

const display = Archivo({ subsets: ["latin"], axes: ["wdth"], variable: "--font-archivo", display: "swap" });
const serif = Newsreader({ subsets: ["latin"], style: ["normal", "italic"], axes: ["opsz"], variable: "--font-newsreader", display: "swap" });
const sans = Schibsted_Grotesk({ subsets: ["latin"], variable: "--font-schibsted", display: "swap" });
const mono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-plex-mono", display: "swap" });

const site = process.env.SITE_URL ?? (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3000");
const description =
  "Bedrock gives a QoreChain contract a second authority root from an independent signature family. If the ML-DSA keys or their verifier fail, an LMS root caps the loss, retires them, and the contract keeps paying its users.";

export const metadata: Metadata = {
  metadataBase: new URL(site),
  title: { default: "Bedrock · Cryptographic continuity for QoreChain", template: "%s · Bedrock" },
  description,
  openGraph: { type: "website", siteName: "Bedrock", description, images: [{ url: "/og.png", width: 1600, height: 900, alt: "Bedrock: two authority roots from independent signature families" }] },
  twitter: { card: "summary_large_image", description, images: ["/og.png"] },
};

export const viewport: Viewport = {
  themeColor: "#090d13",
  colorScheme: "dark",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${serif.variable} ${sans.variable} ${mono.variable}`}>
      <body className="min-h-dvh">
        <SiteHeader />
        <main id="main">{children}</main>
        <SiteFooter />
      </body>
    </html>
  );
}
