import type { Metadata } from "next";
import { Suspense } from "react";
import { PageSkeleton } from "@/components/app/states";
import { TradeView } from "@/components/app/trade/TradeView";

export const metadata: Metadata = { title: "Trade · STEWRA" };

export default function Page() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <TradeView />
    </Suspense>
  );
}
