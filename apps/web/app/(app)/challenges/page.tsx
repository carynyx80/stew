import type { Metadata } from "next";
import { ChallengesView } from "@/components/app/ChallengesView";

export const metadata: Metadata = { title: "Challenges · STEWRA" };

export default function Page() {
  return <ChallengesView />;
}
