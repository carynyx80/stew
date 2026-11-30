import type { Metadata } from "next";
import { Suspense } from "react";
import { BuyView } from "@/components/app/BuyView";
import { PageSkeleton } from "@/components/app/states";

export const metadata: Metadata = { title: "Buy a challenge · STEWRA" };

export default function Page() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <BuyView />
    </Suspense>
  );
}
