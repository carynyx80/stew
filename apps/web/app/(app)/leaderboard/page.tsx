import type { Metadata } from "next";
import { LeaderboardView } from "@/components/app/LeaderboardView";

export const metadata: Metadata = { title: "Leaderboard · STEWRA" };

export default function Page() {
  return <LeaderboardView />;
}
