import type { Metadata } from "next";
import { PayoutsView } from "@/components/app/PayoutsView";

export const metadata: Metadata = { title: "Payouts · STEWRA" };

export default function Page() {
  return <PayoutsView />;
}
