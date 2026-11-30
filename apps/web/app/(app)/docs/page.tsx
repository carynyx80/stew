import type { Metadata } from "next";
import { DocsView } from "@/components/app/StaticPages";

export const metadata: Metadata = { title: "Docs · STEWRA" };

export default function Page() {
  return <DocsView />;
}
