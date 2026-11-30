"use client";
import {
  animate,
  motion,
  useInView,
  useMotionValue,
  useReducedMotion,
  useSpring,
  type HTMLMotionProps,
} from "framer-motion";
import { useEffect, useRef, useState, type ReactNode } from "react";

export const SPRING = { type: "spring", stiffness: 260, damping: 26, mass: 0.9 } as const;
export const EASE_OUT = [0.16, 1, 0.3, 1] as const;

/**
 * Hydration-safe reduced-motion flag: always `false` on the server and on the first client
 * render, then the real preference after mount.
 */
export function useSafeReducedMotion(): boolean {
  const pref = useReducedMotion();
  const [reduced, setReduced] = useState(false);
  useEffect(() => setReduced(!!pref), [pref]);
  return reduced;
}

/** True only for mouse-like pointers (no magnetic/cursor effects on touch). */
export function useFinePointer(): boolean {
  const [fine, setFine] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(hover: hover) and (pointer: fine)");
    const set = () => setFine(mq.matches);
    set();
    mq.addEventListener("change", set);
    return () => mq.removeEventListener("change", set);
  }, []);
  return fine;
}

/** Splits text into words that rise out of a mask, staggered. */
export function WordReveal({
  text,
  className = "",
  wordClassName = "",
  delay = 0,
  stagger = 0.08,
  inView = false,
  highlight = [],
}: {
  text: string;
  className?: string;
  wordClassName?: string;
  delay?: number;
  stagger?: number;
  /** reveal when scrolled into view instead of on mount */
  inView?: boolean;
  /** word indexes to paint with the lemon marker */
  highlight?: number[];
}) {
  const reduced = useSafeReducedMotion();
  const words = text.split(" ");
  const trigger = inView ? { whileInView: "show", viewport: { once: true, amount: 0.5 } } : { animate: "show" };
  return (
    <motion.span className={className} initial="hidden" {...trigger} aria-label={text} role="text">
      {words.map((w, i) => (
        <span key={i} className="inline-block overflow-hidden pb-[0.08em] align-bottom" aria-hidden>
          <motion.span
            className={`inline-block ${highlight.includes(i) ? "relative isolate" : ""} ${wordClassName}`}
            variants={{
              hidden: { y: "105%", rotate: 4 },
              show: {
                y: "0%",
                rotate: 0,
                transition: reduced
                  ? { duration: 0 }
                  : { type: "spring", stiffness: 140, damping: 18, mass: 0.9, delay: delay + i * stagger },
              },
            }}
          >
            {highlight.includes(i) && (
              <motion.span
                aria-hidden
                className="absolute inset-x-[-0.06em] bottom-[0.08em] top-[0.18em] -z-10 origin-left bg-lemon"
                variants={{
                  hidden: { scaleX: 0 },
                  show: {
                    scaleX: 1,
                    transition: reduced ? { duration: 0 } : { duration: 0.7, ease: EASE_OUT, delay: delay + words.length * stagger + 0.15 },
                  },
                }}
              />
            )}
            {w}
          </motion.span>
          {i < words.length - 1 ? " " : ""}
        </span>
      ))}
    </motion.span>
  );
}

/** Fades/slides children up when they enter the viewport. */
export function Reveal({ children, delay = 0, y = 28, className, ...rest }: { children: ReactNode; delay?: number; y?: number } & HTMLMotionProps<"div">) {
  const reduced = useSafeReducedMotion();
  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.25 }}
      transition={reduced ? { duration: 0 } : { duration: 0.8, ease: EASE_OUT, delay }}
      {...rest}
    >
      {children}
    </motion.div>
  );
}

/**
 * Counts from 0 to `value` once in view. Writes straight to the DOM (no re-render per frame).
 * Reduced motion: shows the final value immediately.
 */
export function CountUp({
  value,
  format,
  duration = 1.8,
  className,
}: {
  value: number;
  format: (n: number) => string;
  duration?: number;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const seen = useInView(ref, { once: true, amount: 0.6 });
  const reduced = useSafeReducedMotion();
  const shown = useRef(0);
  const fmtRef = useRef(format);
  fmtRef.current = format;

  useEffect(() => {
    if (!ref.current) return;
    if (!seen) {
      ref.current.textContent = fmtRef.current(shown.current);
      return;
    }
    if (reduced) {
      shown.current = value;
      ref.current.textContent = fmtRef.current(value);
      return;
    }
    const ctl = animate(shown.current, value, {
      duration,
      ease: EASE_OUT,
      onUpdate: (v) => {
        shown.current = v;
        if (ref.current) ref.current.textContent = fmtRef.current(v);
      },
    });
    return () => ctl.stop();
  }, [seen, value, reduced, duration]);

  return (
    <span ref={ref} className={className}>
      {format(0)}
    </span>
  );
}

/** Wraps a child so it is pulled toward the cursor and springs back on leave. */
export function Magnetic({ children, strength = 0.35, className = "" }: { children: ReactNode; strength?: number; className?: string }) {
  const reduced = useSafeReducedMotion();
  const fine = useFinePointer();
  const ref = useRef<HTMLDivElement>(null);
  const mx = useMotionValue(0);
  const my = useMotionValue(0);
  const x = useSpring(mx, { stiffness: 220, damping: 16, mass: 0.6 });
  const y = useSpring(my, { stiffness: 220, damping: 16, mass: 0.6 });
  const active = fine && !reduced;

  return (
    <motion.div
      ref={ref}
      className={`inline-block ${className}`}
      style={active ? { x, y } : undefined}
      onPointerMove={(e) => {
        if (!active || !ref.current) return;
        const r = ref.current.getBoundingClientRect();
        mx.set((e.clientX - (r.left + r.width / 2)) * strength);
        my.set((e.clientY - (r.top + r.height / 2)) * strength);
      }}
      onPointerLeave={() => {
        mx.set(0);
        my.set(0);
      }}
    >
      {children}
    </motion.div>
  );
}

/** A small pulsing "live" dot. */
export function LiveDot({ className = "", color = "bg-lemon" }: { className?: string; color?: string }) {
  return (
    <span className={`relative inline-flex h-2 w-2 ${className}`} aria-hidden>
      <span className={`absolute inline-flex h-full w-full animate-ping rounded-full ${color} opacity-70`} />
      <span className={`relative inline-flex h-2 w-2 rounded-full ${color}`} />
    </span>
  );
}

/** Section eyebrow label. */
export function Eyebrow({ children, dark = false }: { children: ReactNode; dark?: boolean }) {
  return (
    <div
      className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 font-mono text-[11px] uppercase tracking-[0.18em] ${
        dark ? "border-ink-line text-paper/70" : "border-paper-line text-ink/60"
      }`}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-lemon" />
      {children}
    </div>
  );
}
