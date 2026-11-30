import type { Metadata } from "next";
import { DashboardView } from "@/components/app/DashboardView";

export const metadata: Metadata = { title: "Dashboard · STEWRA" };

export default function Page() {
  return <DashboardView />;
}
