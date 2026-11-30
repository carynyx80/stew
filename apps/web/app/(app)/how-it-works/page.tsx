import type { Metadata } from "next";
import { HowItWorksView } from "@/components/app/StaticPages";

export const metadata: Metadata = { title: "How it works · STEWRA" };

export default function Page() {
  return <HowItWorksView />;
}
