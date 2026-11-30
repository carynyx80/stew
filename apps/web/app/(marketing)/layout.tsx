import type { ReactNode } from "react";
import { CursorGlow, TopBar } from "@/components/marketing/chrome";
import { EnterAppProvider } from "@/components/marketing/transition";

export default function MarketingLayout({ children }: { children: ReactNode }) {
  return (
    <EnterAppProvider>
      <div className="grain relative min-h-screen overflow-x-clip bg-paper text-ink">
        <TopBar />
        {children}
        <CursorGlow />
      </div>
    </EnterAppProvider>
  );
}
