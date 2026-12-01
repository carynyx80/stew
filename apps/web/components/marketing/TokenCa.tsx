"use client";
import { ArrowUpRight, Check, Copy, ExternalLink } from "lucide-react";
import { useState } from "react";
import { explorerAddress } from "@stewra/shared";
import { Logo } from "@/components/ui/Logo";
import { BUY_STEWRA_URL, STEWRA_CA } from "@/lib/social";
import { Reveal } from "./motion";

/** Homepage: $STEWRA contract address (CA) with copy, and a Buy $STEWRA box under it. */
export function TokenCa() {
  const [copied, setCopied] = useState(false);
  const hasCa = STEWRA_CA.length > 0;
  const hasBuy = BUY_STEWRA_URL.length > 0;

  const copy = async () => {
    if (!hasCa) return;
    try {
      await navigator.clipboard.writeText(STEWRA_CA);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      /* clipboard blocked: the address is still selectable */
    }
  };

  return (
    <section id="ca" aria-label="$STEWRA contract address" className="relative bg-paper px-4 pb-6 md:px-6">
      <Reveal className="mx-auto max-w-7xl">
        <div className="grid gap-3">
          {/* CA */}
          <div className="rounded-3xl border border-paper-line bg-paper-2 p-4 md:p-5">
            <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
              <div className="flex min-w-0 items-center gap-3">
                <Logo variant="mark" size={36} />
                <div className="min-w-0">
                  <div className="font-mono text-[11px] uppercase tracking-[0.18em] text-ink/50">CA · $STEWRA on Elysium</div>
                  {hasCa ? (
                    <div className="num mt-1 select-all break-all text-sm text-ink md:text-base">{STEWRA_CA}</div>
                  ) : (
                    <div className="mt-1 text-sm font-medium text-ink/60 md:text-base">Contract address announced soon</div>
                  )}
                </div>
              </div>
              {hasCa ? (
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    onClick={copy}
                    className="inline-flex h-10 items-center gap-2 rounded-full bg-ink px-4 text-sm font-semibold text-paper transition-colors hover:bg-ink/85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lemon"
                    aria-label="Copy contract address"
                  >
                    {copied ? <Check className="h-4 w-4 text-lemon" /> : <Copy className="h-4 w-4" />}
                    {copied ? "Copied" : "Copy CA"}
                  </button>
                  <a
                    href={explorerAddress(STEWRA_CA)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-paper-line text-ink/70 transition-colors hover:border-ink hover:text-ink"
                    aria-label="View contract on the Elysium explorer"
                    title="View on explorer"
                  >
                    <ExternalLink className="h-4 w-4" />
                  </a>
                </div>
              ) : null}
            </div>
          </div>

          {/* Buy box */}
          {hasBuy ? (
            <a
              href={BUY_STEWRA_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="group flex items-center justify-between gap-4 rounded-3xl bg-lemon px-5 py-5 text-ink shadow-glow-sm transition-shadow hover:shadow-glow md:px-7 md:py-6"
            >
              <div>
                <div className="font-display text-2xl font-black uppercase tracking-tight md:text-4xl">Buy $STEWRA</div>
                <div className="mt-1 text-sm text-ink/70">Earn a share of every challenge fee, paid live in USDC.</div>
              </div>
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-ink text-lemon transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 md:h-14 md:w-14">
                <ArrowUpRight className="h-6 w-6" />
              </span>
            </a>
          ) : (
            <div className="flex items-center justify-between gap-4 rounded-3xl bg-lemon/60 px-5 py-5 text-ink md:px-7 md:py-6" aria-disabled="true">
              <div>
                <div className="font-display text-2xl font-black uppercase tracking-tight md:text-4xl">Buy $STEWRA</div>
                <div className="mt-1 text-sm text-ink/70">Opening soon. Follow us on X for the launch.</div>
              </div>
              <span className="shrink-0 rounded-full bg-ink px-3 py-1.5 font-mono text-[11px] uppercase tracking-[0.16em] text-lemon">Soon</span>
            </div>
          )}
        </div>
      </Reveal>
    </section>
  );
}
