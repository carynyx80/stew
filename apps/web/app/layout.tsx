import type { Metadata, Viewport } from "next";
import { Geist_Mono, Manrope, Unbounded } from "next/font/google";
import "./globals.css";
import { Providers } from "./providers";

const display = Unbounded({ subsets: ["latin"], variable: "--font-display", weight: ["500", "700", "900"], display: "swap" });
const sans = Manrope({ subsets: ["latin"], variable: "--font-sans", display: "swap" });
const mono = Geist_Mono({ subsets: ["latin"], variable: "--font-mono", display: "swap" });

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
