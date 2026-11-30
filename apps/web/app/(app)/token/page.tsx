import type { Metadata } from "next";
import { TokenView } from "@/components/app/StaticPages";

export const metadata: Metadata = { title: "$STEWRA · STEWRA" };

export default function Page() {
  return <TokenView />;
}
