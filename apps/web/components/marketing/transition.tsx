"use client";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowUpRight } from "lucide-react";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { Logo } from "@/components/ui/Logo";
import { Magnetic, useSafeReducedMotion } from "./motion";

interface Wipe {
  href: string;
  x: number;
  y: number;
}

const Ctx = createContext<(href: string, at?: { x: number; y: number }) => void>(() => {});
export const useEnterApp = () => useContext(Ctx);

const WORD = "STEWRA";

/**
 * Full-screen black wipe used by every "Enter App" button: a black panel grows from the click
 * point (circular clip), the STEWRA wordmark rises, then we router.push(). The panel stays up
 * until the marketing layout unmounts, so the app appears straight out of black.
 */
export function EnterAppProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const reduced = useSafeReducedMotion();
  const [wipe, setWipe] = useState<Wipe | null>(null);
  const pushed = useRef(false);

  useEffect(() => {
    router.prefetch("/app");
    // Restore from bfcache with the overlay still up -> clear it.
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) {
        pushed.current = false;
        setWipe(null);
      }
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, [router]);

  const go = useCallback((href: string, at?: { x: number; y: number }) => {
    if (pushed.current) return;
    pushed.current = true;
    const x = at?.x ?? window.innerWidth / 2;
    const y = at?.y ?? window.innerHeight / 2;
    setWipe({ href, x, y });
  }, []);

  const finish = useCallback(() => {
    if (wipe) router.push(wipe.href);
  }, [router, wipe]);

  useEffect(() => {
    if (!wipe) return;
    document.documentElement.style.overflow = "hidden";
    // Belt & braces: if the animation callback never fires (tab hidden), still navigate.
    const id = setTimeout(() => router.push(wipe.href), reduced ? 400 : 1600);
    // If the soft navigation stalls (route missing, chunk error), fall back to a full page load
    // so the black overlay can never trap the visitor.
    const hard = setTimeout(() => window.location.assign(wipe.href), 5000);
    return () => {
      clearTimeout(id);
      clearTimeout(hard);
      document.documentElement.style.overflow = "";
    };
  }, [wipe, reduced, router]);

  return (
    <Ctx.Provider value={go}>
      {children}
      <AnimatePresence>
        {wipe && (
          <motion.div
            key="wipe"
            className="fixed inset-0 z-[100] flex items-center justify-center bg-ink text-paper"
            initial={reduced ? { opacity: 0 } : { clipPath: `circle(0px at ${wipe.x}px ${wipe.y}px)` }}
            animate={reduced ? { opacity: 1 } : { clipPath: `circle(150vmax at ${wipe.x}px ${wipe.y}px)` }}
            transition={reduced ? { duration: 0.2 } : { duration: 0.75, ease: [0.76, 0, 0.24, 1] }}
            aria-live="polite"
          >
            <span className="sr-only">Opening the STEWRA app</span>
            <div className="flex flex-col items-center gap-6 md:gap-8">
            <motion.div
              aria-hidden
              initial={reduced ? { opacity: 1 } : { opacity: 0, scale: 0.6, rotate: -12 }}
              animate={{ opacity: 1, scale: 1, rotate: 0 }}
              transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 200, damping: 16, delay: 0.25 }}
              className="rounded-[26%] shadow-[0_0_80px_rgba(212,255,58,0.45)]"
            >
              <Logo variant="mark" size={112} glow priority />
            </motion.div>
            <div className="flex overflow-hidden font-display text-[14vw] font-black uppercase leading-none tracking-tightest md:text-[8vw]" aria-hidden>
              {WORD.split("").map((ch, i) => (
                <motion.span
                  key={i}
                  className="inline-block"
                  initial={{ y: reduced ? 0 : "110%" }}
                  animate={{ y: 0 }}
                  transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 180, damping: 20, delay: 0.35 + i * 0.05 }}
                  onAnimationComplete={i === WORD.length - 1 ? finish : undefined}
                >
                  {ch}
                </motion.span>
              ))}
            </div>
            </div>
            <motion.div
              className="absolute bottom-10 left-1/2 h-[3px] w-40 -translate-x-1/2 overflow-hidden rounded-full bg-ink-4"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 0.6 }}
              aria-hidden
            >
              <motion.div
                className="h-full w-1/3 rounded-full bg-lemon"
                animate={reduced ? undefined : { x: ["-100%", "300%"] }}
                transition={{ duration: 1.1, repeat: Infinity, ease: "easeInOut" }}
              />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </Ctx.Provider>
  );
}

/**
 * The one "Enter App" button. Real <a href> so middle/cmd-click and no-JS still work;
 * a plain click plays the wipe.
 */
export function EnterAppButton({
  href = "/app",
  size = "md",
  label = "Enter App",
  magnetic = true,
  variant = "lemon",
  className = "",
}: {
  href?: string;
  size?: "sm" | "md" | "xl";
  label?: string;
  magnetic?: boolean;
  variant?: "lemon" | "ink";
  className?: string;
}) {
  const go = useEnterApp();
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    go(href, { x: e.clientX, y: e.clientY });
  };
  const sizes = {
    sm: "h-10 gap-1.5 px-4 text-[13px]",
    md: "h-14 gap-2 px-7 text-[15px]",
    xl: "h-20 gap-3 px-10 text-lg md:h-24 md:px-14 md:text-xl",
  }[size];
  const ink = variant === "ink";
  const btn = (
    <a
      href={href}
      onClick={onClick}
      className={`group relative inline-flex shrink-0 items-center justify-center overflow-hidden whitespace-nowrap rounded-full font-display font-bold uppercase tracking-tight shadow-[0_1px_0_rgba(0,0,0,0.08)] outline-none transition-shadow hover:shadow-glow focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 ${ink ? "bg-ink text-lemon" : "bg-lemon text-ink"} ${sizes} ${className}`}
    >
      <span className={`absolute inset-0 -translate-x-full ${ink ? "bg-ink-3" : "bg-lemon-light"} transition-transform duration-500 ease-out group-hover:translate-x-0`} aria-hidden />
      <span className="relative">{label}</span>
      <span
        className={`relative grid place-items-center rounded-full transition-transform duration-300 group-hover:rotate-45 [height:1.6em] [width:1.6em] ${
          ink ? "bg-lemon text-ink" : "bg-ink text-lemon"
        }`}
      >
        <ArrowUpRight className="h-[0.95em] w-[0.95em]" strokeWidth={2.5} />
      </span>
    </a>
  );
  return magnetic ? <Magnetic strength={size === "xl" ? 0.3 : 0.4}>{btn}</Magnetic> : btn;
}
