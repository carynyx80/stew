import type { Metadata } from "next";
import { ChallengePicker } from "@/components/marketing/ChallengePicker";
import { Faq } from "@/components/marketing/Faq";
import { FinalCta, Footer } from "@/components/marketing/Footer";
import { Hero } from "@/components/marketing/Hero";
import { Holders } from "@/components/marketing/Holders";
import { HowItWorks } from "@/components/marketing/HowItWorks";
import { MarketsOpen } from "@/components/marketing/MarketsOpen";
import { PayoutTicker } from "@/components/marketing/PayoutTicker";
import { StatsStrip } from "@/components/marketing/StatsStrip";
import { TokenCa } from "@/components/marketing/TokenCa";

export const metadata: Metadata = {
  title: "STEWRA · Pass the challenge. Get paid.",
  description:
    "24/7 stocks, gold and index prop challenges on Elysium. Trade simulated capital on live Hyperliquid prices and get paid in USDC. $STEWRA holders earn a share of every challenge fee.",
};

export default function HomePage() {
  return (
    <main>
      <Hero />
      <TokenCa />
      <StatsStrip />
      <PayoutTicker />
      <ChallengePicker />
      <MarketsOpen />
      <Holders />
      <HowItWorks />
      <Faq />
      <FinalCta />
      <Footer />
    </main>
  );
}
