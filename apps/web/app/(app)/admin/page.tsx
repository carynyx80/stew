import type { Metadata } from "next";
import { AdminView } from "@/components/app/admin/AdminView";

export const metadata: Metadata = { title: "Admin · STEWRA" };

export default function Page() {
  return <AdminView />;
}
