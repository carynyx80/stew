"use client";
import { AnimatePresence, motion, useMotionValue, useMotionValueEvent, useScroll, useSpring } from "framer-motion";
import { Menu, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Logo } from "@/components/ui/Logo";
import { EnterAppButton } from "./transition";
import { XLink } from "@/components/ui/XLink";
import { useFinePointer, useSafeReducedMotion } from "./motion";

/** Lemon glow that trails the cursor (multiply blend: tints white, vanishes on black). */
export function CursorGlow() {
  const fine = useFinePointer();
  const reduced = useSafeReducedMotion();
  const enabled = fine && !reduced;
  const mx = useMotionValue(-1000);
  const my = useMotionValue(-1000);
  const x = useSpring(mx, { stiffness: 120, damping: 22, mass: 0.6 });
  const y = useSpring(my, { stiffness: 120, damping: 22, mass: 0.6 });
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    const move = (e: PointerEvent) => {
      mx.set(e.clientX);
      my.set(e.clientY);
      setVisible(true);
    };
    const leave = () => setVisible(false);
    window.addEventListener("pointermove", move, { passive: true });
    document.documentElement.addEventListener("pointerleave", leave);
    return () => {
      window.removeEventListener("pointermove", move);
      document.documentElement.removeEventListener("pointerleave", leave);
    };
  }, [enabled, mx, my]);

  if (!enabled) return null;
  return (
    <motion.div
      aria-hidden
      className="pointer-events-none fixed left-0 top-0 z-[55] h-[520px] w-[520px] rounded-full mix-blend-multiply"
      style={{
        x,
        y,
        translateX: "-50%",
        translateY: "-50%",
        background: "radial-gradient(circle, rgba(212,255,58,0.55) 0%, rgba(212,255,58,0.18) 35%, rgba(212,255,58,0) 70%)",
      }}
      animate={{ opacity: visible ? 1 : 0 }}
      transition={{ duration: 0.4 }}
    />
  );
}

const LINKS = [
  { href: "#challenges", label: "Challenges" },
  { href: "#markets", label: "Markets" },
  { href: "#holders", label: "$STEWRA" },
  { href: "#how", label: "How it works" },
  { href: "#faq", label: "FAQ" },
];

/** Minimal top bar: hides while scrolling down, returns on scroll up, frosts after the hero. */
export function TopBar() {
  const { scrollY } = useScroll();
  const [hidden, setHidden] = useState(false);
  const [solid, setSolid] = useState(false);
  const [open, setOpen] = useState(false);

  useMotionValueEvent(scrollY, "change", (v) => {
    const prev = scrollY.getPrevious() ?? 0;
    setSolid(v > 24);
    setHidden(v > prev && v > 240 && !open);
  });

  useEffect(() => {
    if (!open) return;
    const close = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [open]);

  return (
    <motion.header
      className="fixed inset-x-0 top-0 z-50 px-4 pt-3 md:px-6 md:pt-4"
      animate={{ y: hidden ? "-120%" : "0%" }}
      transition={{ type: "spring", stiffness: 300, damping: 32 }}
    >
      <nav
        className={`mx-auto flex h-14 max-w-7xl items-center justify-between rounded-full border pl-4 pr-2 transition-colors duration-300 md:pl-5 ${
          solid || open ? "border-paper-line bg-paper/80 shadow-[0_8px_30px_rgba(10,10,10,0.06)] backdrop-blur-xl" : "border-transparent bg-transparent"
        }`}
        aria-label="Main"
      >
        <a href="#top" aria-label="STEWRA home" className="rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ink">
          <Logo variant="full" size={28} tone="dark" priority />
        </a>
        <ul className="hidden items-center gap-1 lg:flex">
          {LINKS.map((l) => (
            <li key={l.href}>
              <a href={l.href} className="rounded-full px-3.5 py-2 text-sm font-semibold text-ink/70 transition-colors hover:bg-ink/5 hover:text-ink">
                {l.label}
              </a>
            </li>
          ))}
        </ul>
        <div className="flex items-center gap-1.5">
          <XLink tone="dark" size="sm" />
          <EnterAppButton size="sm" magnetic={false} />
          <button
            type="button"
            className="grid h-10 w-10 place-items-center rounded-full text-ink hover:bg-ink/5 lg:hidden"
            aria-label={open ? "Close menu" : "Open menu"}
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
          >
            {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </nav>
      <AnimatePresence>
        {open && (
          <motion.ul
            initial={{ opacity: 0, y: -8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.98 }}
            transition={{ type: "spring", stiffness: 380, damping: 30 }}
            className="mx-auto mt-2 max-w-7xl overflow-hidden rounded-3xl border border-paper-line bg-paper/95 p-2 shadow-[0_20px_60px_rgba(10,10,10,0.12)] backdrop-blur-xl lg:hidden"
          >
            {LINKS.map((l) => (
              <li key={l.href}>
                <a
                  href={l.href}
                  onClick={() => setOpen(false)}
                  className="block rounded-2xl px-4 py-3.5 font-display text-lg font-bold uppercase tracking-tight hover:bg-paper-2"
                >
                  {l.label}
                </a>
              </li>
            ))}
          </motion.ul>
        )}
      </AnimatePresence>
    </motion.header>
  );
}
