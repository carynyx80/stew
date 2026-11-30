import type { Metadata } from "next";
import { RewardsView } from "@/components/app/RewardsView";

export const metadata: Metadata = { title: "Holder rewards · STEWRA" };

export default function Page() {
  return <RewardsView />;
}
