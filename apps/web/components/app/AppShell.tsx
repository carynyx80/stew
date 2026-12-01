"use client";
import { XLink } from "@/components/ui/XLink";
import { AnimatePresence, LayoutGroup, motion } from "framer-motion";
import {
  AlertTriangle,
  BookOpen,
  ChartCandlestick,
  Coins,
  FileText,
  Gem,
  HandCoins,
  Layers,
  LayoutDashboard,
  Lightbulb,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Shield,
  ShoppingCart,
  Trophy,
  X,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useAccount, useReadContracts, useSwitchChain } from "wagmi";
import { ERC20_ABI } from "@stewra/shared";
import { useAuth } from "@/lib/auth";
import { env } from "@/lib/env";
import { useLive } from "@/lib/ws";
import { Logo } from "@/components/ui/Logo";
import { useConfig, useMounted } from "./hooks";
import { cn, errMsg, tokenFmt } from "./lib";
import { WalletButton } from "./states";
import { Button, ToastProvider, useFocusTrap } from "./ui";

interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  admin?: boolean;
}

const NAV: NavItem[] = [
  { href: "/app", label: "Dashboard", icon: LayoutDashboard },
  { href: "/trade", label: "Trade", icon: ChartCandlestick },
  { href: "/challenges", label: "Challenges", icon: Layers },
  { href: "/buy", label: "Buy Challenge", icon: ShoppingCart },
  { href: "/payouts", label: "Payouts", icon: HandCoins },
  { href: "/rewards", label: "Holder Rewards", icon: Coins },
  { href: "/leaderboard", label: "Leaderboard", icon: Trophy },
  { href: "/how-it-works", label: "How it works", icon: Lightbulb },
  { href: "/docs", label: "Docs", icon: BookOpen },
  { href: "/token", label: "$STEWRA", icon: Gem },
  { href: "/admin", label: "Admin", icon: Shield, admin: true },
];

const STORAGE_KEY = "stewra.sidebar.collapsed";
const W_OPEN = 248;
const W_CLOSED = 76;

function isActive(pathname: string, href: string) {
  if (href === "/app") return pathname === "/app";
  return pathname === href || pathname.startsWith(href + "/");
}

function BrandLink({ collapsed }: { collapsed: boolean }) {
  return (
    <Link href="/" className="flex h-10 items-center gap-2.5 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lemon/60" aria-label="STEWRA home">
      {/* mark stays put; the wordmark (same styling as <Logo variant="full">) animates in/out */}
      <Logo variant="mark" size={36} glow priority />
      <AnimatePresence initial={false}>
        {!collapsed ? (
          <motion.span
            key="wordmark"
            initial={{ opacity: 0, x: -6 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -6 }}
            transition={{ duration: 0.15 }}
            className="whitespace-nowrap font-display font-bold uppercase leading-none tracking-tight text-white"
            style={{ fontSize: 20 }}
          >
            STEWRA
          </motion.span>
        ) : null}
      </AnimatePresence>
    </Link>
  );
}

function NavList({ collapsed, layoutId, onNavigate }: { collapsed: boolean; layoutId: string; onNavigate?: () => void }) {
  const pathname = usePathname() || "";
  const { me } = useAuth();
  const mounted = useMounted();
  const items = NAV.filter((i) => !i.admin || (mounted && me?.isAdmin));
  return (
    <nav aria-label="App" className="flex flex-col gap-0.5">
      {items.map((item) => {
        const active = isActive(pathname, item.href);
        const Icon = item.icon;
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={onNavigate}
            aria-current={active ? "page" : undefined}
            className={cn(
              "group relative flex h-10 items-center gap-3 rounded-xl px-3 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lemon/60",
              active ? "text-paper" : "text-muted hover:bg-ink-3/70 hover:text-paper",
              collapsed && "justify-center px-0",
            )}
          >
            {active ? (
              <motion.span
                layoutId={layoutId}
                className="absolute inset-0 rounded-xl border border-lemon/25 bg-lemon/10"
                transition={{ type: "spring", stiffness: 500, damping: 40 }}
              >
                <span className="absolute left-0 top-1/2 h-5 w-[3px] -translate-x-[1px] -translate-y-1/2 rounded-full bg-lemon shadow-glow-sm" />
              </motion.span>
            ) : null}
            <Icon className={cn("relative z-10 h-[18px] w-[18px] shrink-0", active && "text-lemon")} aria-hidden />
            {!collapsed ? <span className="relative z-10 truncate">{item.label}</span> : <span className="sr-only">{item.label}</span>}
            {collapsed ? (
              <span
                role="tooltip"
                className="pointer-events-none absolute left-full top-1/2 z-50 ml-3 -translate-y-1/2 translate-x-1 whitespace-nowrap rounded-lg border border-ink-line bg-ink-3 px-2.5 py-1.5 text-xs font-semibold text-paper opacity-0 shadow-xl transition-all duration-150 group-hover:translate-x-0 group-hover:opacity-100 group-focus-visible:translate-x-0 group-focus-visible:opacity-100"
              >
                {item.label}
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}

/** display-only compact number for the collapsed rail */
function compactUsd(n: number): string {
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}k`;
  return `$${n}`;
}

function UsdcBalance({ collapsed }: { collapsed: boolean }) {
  const mounted = useMounted();
  const cfg = useConfig();
  const { address, isConnected } = useAccount();
  const token = (cfg.data?.usdcAddress || env.usdcAddress || "") as `0x${string}` | "";
  const enabled = mounted && isConnected && !!address && !!token;
  const r = useReadContracts({
    contracts: token
      ? [
          { address: token, abi: ERC20_ABI, functionName: "balanceOf", args: [address ?? "0x0000000000000000000000000000000000000000"], chainId: env.chainId },
          { address: token, abi: ERC20_ABI, functionName: "decimals", chainId: env.chainId },
        ]
      : [],
    query: { enabled, refetchInterval: 20_000 },
  });
  if (!enabled) return null;
  const bal = r.data?.[0]?.result as bigint | undefined;
  const dec = (r.data?.[1]?.result as number | undefined) ?? 6;
  if (bal === undefined) return null;
  const text = tokenFmt(bal, dec, 2);
  if (collapsed) {
    return (
      <div className="num text-center text-[10px] text-muted" title={`${text} USDC on Elysium`}>
        {compactUsd(Number(bal / 10n ** BigInt(dec)))}
      </div>
    );
  }
  return (
    <div className="flex items-center justify-between rounded-xl border border-ink-line bg-ink px-3 py-2">
      <span className="text-[11px] font-medium uppercase tracking-wider text-muted">USDC</span>
      <span className="num text-sm text-paper">{text}</span>
    </div>
  );
}

function NetworkStatus({ collapsed }: { collapsed: boolean }) {
  const mounted = useMounted();
  const { connected } = useLive();
  const { chainId, isConnected } = useAccount();
  const cfg = useConfig();
  const paper = cfg.data?.mode === "paper";
  const onChain = mounted && isConnected && chainId === env.chainId;
  const dot = connected ? "bg-lemon shadow-glow-sm" : cfg.isError ? "bg-loss" : "bg-amber-400";
  const label = connected ? "Live" : cfg.isError ? "API offline" : "Polling";
  return (
    <div className={cn("flex items-center gap-2", collapsed ? "flex-col" : "justify-between")}>
      <div className="flex items-center gap-2 text-xs text-muted" title={`${label} · ${onChain ? "Elysium" : "Not on Elysium"}`}>
        <span className="relative flex h-2 w-2">
          {connected ? <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-lemon opacity-60" /> : null}
          <span className={cn("relative inline-flex h-2 w-2 rounded-full", dot)} />
        </span>
        {!collapsed ? (
          <span>
            {label}
            <span className="text-muted-dark"> · {mounted && isConnected ? (onChain ? "Elysium" : "Wrong chain") : "Elysium"}</span>
          </span>
        ) : null}
      </div>
      {paper ? (
        <span className="rounded-full bg-lemon px-2 py-0.5 text-[9px] font-black uppercase tracking-wider text-ink" title="Paper mode: payments and payouts are simulated">
          {collapsed ? "P" : "Paper mode"}
        </span>
      ) : null}
    </div>
  );
}

function SidebarBody({ collapsed, layoutId, onNavigate, onToggle, onClose }: { collapsed: boolean; layoutId: string; onNavigate?: () => void; onToggle?: () => void; onClose?: () => void }) {
  return (
    <div className="flex h-full flex-col gap-4 p-3">
      <div className={cn("flex items-center px-1 pt-1", collapsed ? "flex-col gap-3" : "justify-between")}>
        <BrandLink collapsed={collapsed} />
        {onToggle ? (
          <button
            onClick={onToggle}
            className="rounded-lg p-2 text-muted transition-colors hover:bg-ink-3 hover:text-paper focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lemon/60"
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-expanded={!collapsed}
          >
            {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
          </button>
        ) : null}
        {onClose ? (
          <button onClick={onClose} className="rounded-lg p-2 text-muted hover:bg-ink-3 hover:text-paper" aria-label="Close menu">
            <X className="h-4 w-4" />
          </button>
        ) : null}
      </div>
      <div className={cn("-mx-1 min-h-0 flex-1 px-1 [scrollbar-width:thin]", collapsed ? "overflow-visible" : "overflow-y-auto")}>
        <LayoutGroup id={layoutId}>
          <NavList collapsed={collapsed} layoutId={layoutId} onNavigate={onNavigate} />
        </LayoutGroup>
      </div>
      <div className="space-y-2.5 border-t border-ink-line pt-3">
        <UsdcBalance collapsed={collapsed} />
        <WalletButton collapsed={collapsed} />
        <div className={cn("flex", collapsed ? "justify-center" : "justify-start")}>
          <XLink tone="light" size="sm" label={collapsed ? undefined : "Follow on X"} />
        </div>
        <NetworkStatus collapsed={collapsed} />
      </div>
    </div>
  );
}

function WrongNetworkBanner() {
  const mounted = useMounted();
  const { isConnected, chainId } = useAccount();
  const { switchChain, isPending, error } = useSwitchChain();
  if (!mounted || !isConnected || chainId === env.chainId) return null;
  return (
    <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} className="overflow-hidden border-b border-loss/30 bg-loss/10">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-sm sm:px-6">
        <div className="flex items-center gap-2 text-paper">
          <AlertTriangle className="h-4 w-4 text-loss" />
          <span>
            Your wallet is on the wrong network. STEWRA runs on <b>Elysium</b> (chain {env.chainId}).
            {error ? <span className="ml-2 text-xs text-muted">{errMsg(error)}</span> : null}
          </span>
        </div>
        <Button size="sm" loading={isPending} onClick={() => switchChain({ chainId: env.chainId })}>
          Switch to Elysium
        </Button>
      </div>
    </motion.div>
  );
}

function MobileDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref, open, onClose);
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);
  return (
    <AnimatePresence>
      {open ? (
        <div className="fixed inset-0 z-[70] lg:hidden">
          <motion.div className="absolute inset-0 bg-black/70 backdrop-blur-sm" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} aria-hidden />
          <motion.div
            ref={ref}
            role="dialog"
            aria-modal="true"
            aria-label="Navigation"
            tabIndex={-1}
            initial={{ x: "-100%" }}
            animate={{ x: 0 }}
            exit={{ x: "-100%" }}
            transition={{ type: "spring", stiffness: 420, damping: 40 }}
            className="absolute inset-y-0 left-0 w-[84vw] max-w-[300px] border-r border-ink-line bg-ink-2 outline-none"
          >
            <SidebarBody collapsed={false} layoutId="nav-active-mobile" onNavigate={onClose} onClose={onClose} />
          </motion.div>
        </div>
      ) : null}
    </AnimatePresence>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() || "";
  const [collapsed, setCollapsed] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem(STORAGE_KEY) === "1");
    } catch {
      /* storage unavailable */
    }
    setReady(true);
  }, []);

  useEffect(() => setDrawer(false), [pathname]);

  const toggle = () =>
    setCollapsed((c) => {
      try {
        localStorage.setItem(STORAGE_KEY, c ? "0" : "1");
      } catch {
        /* ignore */
      }
      return !c;
    });

  return (
    <ToastProvider>
      <div className="min-h-screen bg-ink text-paper antialiased selection:bg-lemon selection:text-ink">
        {/* desktop sidebar */}
        <motion.aside
          initial={false}
          animate={{ width: collapsed ? W_CLOSED : W_OPEN }}
          transition={ready ? { type: "spring", stiffness: 380, damping: 38 } : { duration: 0 }}
          className="fixed inset-y-0 left-0 z-40 hidden border-r border-ink-line bg-ink-2 lg:block"
        >
          <SidebarBody collapsed={collapsed} layoutId="nav-active-desktop" onToggle={toggle} />
        </motion.aside>

        {/* mobile top bar: only the menu button + logo, all navigation lives in the drawer */}
        <div className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-ink-line bg-ink/85 px-4 backdrop-blur lg:hidden">
          <button
            onClick={() => setDrawer(true)}
            className="rounded-lg p-2 text-paper hover:bg-ink-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lemon/60"
            aria-label="Open menu"
            aria-expanded={drawer}
          >
            <Menu className="h-5 w-5" />
          </button>
          <BrandLink collapsed={false} />
        </div>
        <MobileDrawer open={drawer} onClose={() => setDrawer(false)} />

        <div className={cn("transition-[padding] duration-300 ease-out", collapsed ? "lg:pl-[76px]" : "lg:pl-[248px]")}>
          <WrongNetworkBanner />
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.main
              key={pathname}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
              className="mx-auto w-full max-w-[1500px] px-4 py-6 sm:px-6 lg:py-8"
            >
              {children}
            </motion.main>
          </AnimatePresence>
          <footer className="mx-auto max-w-[1500px] px-4 pb-8 text-[11px] text-muted-dark sm:px-6">
            <FileText className="mr-1 inline h-3 w-3" />
            Simulated trading on live Hyperliquid prices. Challenge fees are non-refundable. Not investment advice.
          </footer>
        </div>
      </div>
    </ToastProvider>
  );
}
