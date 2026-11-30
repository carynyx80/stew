import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { Providers } from "./providers";

// Self-hosted variable fonts (no build-time network dependency).
const display = localFont({ src: "./fonts/Unbounded.woff2", variable: "--font-display", weight: "500 900", display: "swap" });
const sans = localFont({ src: "./fonts/Manrope.woff2", variable: "--font-sans", weight: "400 800", display: "swap" });
const mono = localFont({ src: "./fonts/GeistMono.woff2", variable: "--font-mono", weight: "400 700", display: "swap" });

export const metadata: Metadata = {
  title: "STEWRA · Pass the challenge. Get paid.",
  description: "24/7 stocks, gold and index prop firm on Elysium. Trade simulated capital on live Hyperliquid prices and get paid in USDC.",
  manifest: "/site.webmanifest",
  openGraph: {
    title: "STEWRA · Pass the challenge. Get paid.",
    description: "Trade stocks, gold and indexes 24/7 on live Hyperliquid prices. Pass the challenge, get paid in USDC.",
    images: [{ url: "/logo-512.png", width: 512, height: 512, alt: "STEWRA" }],
  },
  twitter: { card: "summary", title: "STEWRA", description: "Pass the challenge. Get paid.", images: ["/logo-512.png"] },
};

export const viewport: Viewport = { themeColor: "#0A0A0A", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${sans.variable} ${mono.variable}`} suppressHydrationWarning>
      <body className="bg-paper text-ink">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
