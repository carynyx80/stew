"use client";
import { AnimatePresence, motion } from "framer-motion";
import { Loader2, X } from "lucide-react";
import {
  createContext,
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type HTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { cn } from "../lib";

/* ───────────────────────── Button ───────────────────────── */

type Variant = "primary" | "secondary" | "ghost" | "danger" | "outline";
type Size = "sm" | "md" | "lg";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  icon?: ReactNode;
}

const variants: Record<Variant, string> = {
  primary: "bg-lemon text-ink hover:bg-lemon-light shadow-[0_0_0_0_rgba(212,255,58,0)] hover:shadow-glow-sm",
  secondary: "bg-ink-3 text-paper hover:bg-ink-4 border border-ink-line",
  outline: "border border-ink-line text-paper hover:border-lemon/60 hover:text-lemon",
  ghost: "text-muted hover:text-paper hover:bg-ink-3",
  danger: "bg-loss/15 text-loss border border-loss/40 hover:bg-loss/25",
};
const sizes: Record<Size, string> = {
  sm: "h-8 px-3 text-xs gap-1.5 rounded-lg",
  md: "h-10 px-4 text-sm gap-2 rounded-xl",
  lg: "h-12 px-6 text-base gap-2 rounded-xl",
};

/** Button styling for links (avoid nesting <button> inside <a>). */
export function buttonCls(variant: Variant = "primary", size: Size = "md", className?: string) {
  return cn(
    "inline-flex select-none items-center justify-center font-semibold transition-all duration-150 active:scale-[0.98]",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lemon/70 focus-visible:ring-offset-2 focus-visible:ring-offset-ink",
    variants[variant],
    sizes[size],
    className,
  );
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "primary", size = "md", loading, icon, className, children, disabled, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={cn(
        "inline-flex select-none items-center justify-center font-semibold transition-all duration-150 active:scale-[0.98]",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lemon/70 focus-visible:ring-offset-2 focus-visible:ring-offset-ink",
        "disabled:pointer-events-none disabled:opacity-40",
        variants[variant],
        sizes[size],
        className,
      )}
      {...rest}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  );
});

/* ───────────────────────── Card ───────────────────────── */

export function Card({ className, children, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn("rounded-2xl border border-ink-line bg-ink-2 p-5", className)} {...rest}>
      {children}
    </div>
  );
}

export function CardTitle({ children, className, right }: { children: ReactNode; className?: string; right?: ReactNode }) {
  return (
    <div className={cn("mb-4 flex items-center justify-between gap-3", className)}>
      <h2 className="font-display text-sm font-medium uppercase tracking-wider text-paper/90">{children}</h2>
      {right}
    </div>
  );
}

export function Stat({ label, value, sub, className }: { label: ReactNode; value: ReactNode; sub?: ReactNode; className?: string }) {
  return (
    <div className={cn("min-w-0", className)}>
      <div className="text-[11px] font-medium uppercase tracking-wider text-muted">{label}</div>
      <div className="num mt-1 truncate text-lg text-paper">{value}</div>
      {sub ? <div className="mt-0.5 text-xs text-muted">{sub}</div> : null}
    </div>
  );
}

/* ───────────────────────── Badge ───────────────────────── */

type Tone = "lemon" | "loss" | "muted" | "amber" | "paper" | "info";
const tones: Record<Tone, string> = {
  lemon: "bg-lemon/15 text-lemon border-lemon/30",
  loss: "bg-loss/15 text-loss border-loss/40",
  muted: "bg-ink-3 text-muted border-ink-line",
  amber: "bg-amber-400/15 text-amber-300 border-amber-400/30",
  paper: "bg-paper/10 text-paper border-paper/20",
  info: "bg-sky-400/10 text-sky-300 border-sky-400/30",
};
export function Badge({ tone = "muted", children, className, dot }: { tone?: Tone; children: ReactNode; className?: string; dot?: boolean }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide", tones[tone], className)}>
      {dot ? <span className="h-1.5 w-1.5 rounded-full bg-current" /> : null}
      {children}
    </span>
  );
}

/* ───────────────────────── ProgressBar ───────────────────────── */

/**
 * value in bps (0..10000). `danger` mode colours by usage: lemon → amber (>70%) → red (>90%, pulsing).
 */
export function ProgressBar({ bps, danger = false, className, label }: { bps: number; danger?: boolean; className?: string; label?: string }) {
  const pct = Math.max(0, Math.min(100, bps / 100));
  const level = !danger ? "ok" : pct > 90 ? "red" : pct > 70 ? "amber" : "ok";
  const color = level === "red" ? "bg-loss" : level === "amber" ? "bg-amber-400" : "bg-lemon";
  return (
    <div
      className={cn("relative h-2 w-full overflow-hidden rounded-full bg-ink-4", className)}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct)}
      aria-label={label}
    >
      <motion.div
        className={cn("h-full rounded-full transition-colors duration-500", color, level === "red" && "animate-pulse")}
        initial={{ width: 0 }}
        animate={{ width: `${pct}%` }}
        transition={{ type: "spring", stiffness: 120, damping: 22 }}
      />
    </div>
  );
}

/* ───────────────────────── Tabs ───────────────────────── */

export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
  className,
  layoutId,
  size = "md",
}: {
  tabs: { id: T; label: ReactNode }[];
  value: T;
  onChange: (v: T) => void;
  className?: string;
  layoutId?: string;
  size?: "sm" | "md";
}) {
  const auto = useId();
  const lid = layoutId ?? `tabs-${auto}`;
  return (
    <div role="tablist" className={cn("flex gap-1 overflow-x-auto rounded-xl border border-ink-line bg-ink p-1 [scrollbar-width:none]", className)}>
      {tabs.map((t) => {
        const active = t.id === value;
        return (
          <button
            key={t.id}
            role="tab"
            aria-selected={active}
            onClick={() => onChange(t.id)}
            className={cn(
              "relative shrink-0 whitespace-nowrap rounded-lg font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lemon/60",
              size === "sm" ? "px-2.5 py-1 text-xs" : "px-3.5 py-1.5 text-sm",
              active ? "text-ink" : "text-muted hover:text-paper",
            )}
          >
            {active ? (
              <motion.span layoutId={lid} className="absolute inset-0 rounded-lg bg-lemon" transition={{ type: "spring", stiffness: 500, damping: 38 }} />
            ) : null}
            <span className="relative z-10">{t.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/* ───────────────────────── Skeleton ───────────────────────── */

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("animate-pulse rounded-lg bg-ink-3", className)} />;
}

/* ───────────────────────── Inputs ───────────────────────── */

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { suffix?: ReactNode; invalid?: boolean }>(function Input(
  { className, suffix, invalid, ...rest },
  ref,
) {
  return (
    <div
      className={cn(
        "flex h-10 items-center rounded-xl border bg-ink px-3 transition-colors focus-within:border-lemon/60",
        invalid ? "border-loss/60" : "border-ink-line",
        className,
      )}
    >
      <input ref={ref} className="num min-w-0 flex-1 bg-transparent text-sm text-paper outline-none placeholder:text-muted-dark" {...rest} />
      {suffix ? <span className="ml-2 shrink-0 text-xs text-muted">{suffix}</span> : null}
    </div>
  );
});

export function Field({ label, hint, children, className }: { label: ReactNode; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={cn("block", className)}>
      <span className="mb-1.5 flex items-center justify-between text-xs font-medium text-muted">
        <span>{label}</span>
        {hint ? <span className="text-muted-dark">{hint}</span> : null}
      </span>
      {children}
    </label>
  );
}

export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="group inline-flex items-center gap-2.5 text-sm text-paper disabled:opacity-40"
    >
      <span className={cn("relative h-5 w-9 rounded-full border transition-colors", checked ? "border-lemon bg-lemon" : "border-ink-line bg-ink-4")}>
        <motion.span
          className={cn("absolute top-0.5 h-3.5 w-3.5 rounded-full", checked ? "bg-ink" : "bg-muted")}
          animate={{ left: checked ? 18 : 2 }}
          transition={{ type: "spring", stiffness: 600, damping: 35 }}
        />
      </span>
      {label ? <span>{label}</span> : null}
    </button>
  );
}

/* ───────────────────────── Focus trap ───────────────────────── */

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/** Traps Tab focus inside `ref` while active, restores focus on deactivate, and calls onEscape on Escape. */
export function useFocusTrap(ref: React.RefObject<HTMLElement | null>, active: boolean, onEscape?: () => void) {
  const escRef = useRef(onEscape);
  escRef.current = onEscape;
  useEffect(() => {
    if (!active) return;
    const prev = document.activeElement as HTMLElement | null;
    const el = ref.current;
    const focusFirst = () => {
      const items = el?.querySelectorAll<HTMLElement>(FOCUSABLE);
      (items && items.length ? items[0] : el)?.focus();
    };
    const raf = requestAnimationFrame(focusFirst);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        escRef.current?.();
        return;
      }
      if (e.key !== "Tab" || !el) return;
      const items = Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((n) => n.offsetParent !== null || n === document.activeElement);
      if (items.length === 0) {
        e.preventDefault();
        el.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === first || !el.contains(document.activeElement))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (document.activeElement === last || !el.contains(document.activeElement))) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("keydown", onKey, true);
      prev?.focus?.();
    };
  }, [active, ref]);
}

/* ───────────────────────── Modal ───────────────────────── */

export function Modal({ open, onClose, title, children, className }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useFocusTrap(ref, open, onClose);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return null;
  return createPortal(
    <AnimatePresence>
      {open ? (
        <div className="fixed inset-0 z-[80] flex items-end justify-center p-0 sm:items-center sm:p-4">
          <motion.div className="absolute inset-0 bg-black/70 backdrop-blur-sm" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} />
          <motion.div
            ref={ref}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            tabIndex={-1}
            initial={{ opacity: 0, y: 24, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 24, scale: 0.98 }}
            transition={{ type: "spring", stiffness: 380, damping: 32 }}
            className={cn("relative w-full max-w-md rounded-t-2xl border border-ink-line bg-ink-2 p-5 text-paper shadow-2xl outline-none sm:rounded-2xl", className)}
          >
            <div className="mb-4 flex items-center justify-between">
              <h2 id={titleId} className="font-display text-base font-medium">
                {title}
              </h2>
              <button onClick={onClose} className="rounded-lg p-1.5 text-muted hover:bg-ink-3 hover:text-paper" aria-label="Close">
                <X className="h-4 w-4" />
              </button>
            </div>
            {children}
          </motion.div>
        </div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}

/* ───────────────────────── Toast ───────────────────────── */

type ToastKind = "success" | "error" | "info";
interface ToastItem {
  id: number;
  kind: ToastKind;
  title: string;
  body?: string;
}
const ToastCtx = createContext<{ push: (kind: ToastKind, title: string, body?: string) => void }>({ push: () => {} });

export function useToast() {
  const { push } = useContext(ToastCtx);
  return {
    success: (title: string, body?: string) => push("success", title, body),
    error: (title: string, body?: string) => push("error", title, body),
    info: (title: string, body?: string) => push("info", title, body),
  };
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const idRef = useRef(0);
  const push = useCallback((kind: ToastKind, title: string, body?: string) => {
    const id = ++idRef.current;
    setItems((s) => [...s.slice(-3), { id, kind, title, body }]);
    setTimeout(() => setItems((s) => s.filter((t) => t.id !== id)), kind === "error" ? 7000 : 4500);
  }, []);
  return (
    <ToastCtx.Provider value={{ push }}>
      {children}
      <div className="pointer-events-none fixed bottom-4 left-4 right-4 z-[90] flex flex-col items-end gap-2 sm:left-auto sm:w-96" aria-live="polite" role="status">
        <AnimatePresence initial={false}>
          {items.map((t) => (
            <motion.div
              key={t.id}
              layout
              initial={{ opacity: 0, y: 16, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, x: 40 }}
              transition={{ type: "spring", stiffness: 420, damping: 32 }}
              className={cn(
                "pointer-events-auto w-full rounded-xl border bg-ink-2/95 px-4 py-3 shadow-2xl backdrop-blur",
                t.kind === "success" ? "border-lemon/40" : t.kind === "error" ? "border-loss/50" : "border-ink-line",
              )}
            >
              <div className="flex items-start gap-3">
                <span className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", t.kind === "success" ? "bg-lemon" : t.kind === "error" ? "bg-loss" : "bg-muted")} />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-paper">{t.title}</div>
                  {t.body ? <div className="mt-0.5 break-words text-xs text-muted">{t.body}</div> : null}
                </div>
                <button className="text-muted hover:text-paper" aria-label="Dismiss" onClick={() => setItems((s) => s.filter((x) => x.id !== t.id))}>
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </ToastCtx.Provider>
  );
}

/* ───────────────────────── Table ───────────────────────── */

export function Table({ head, children, className, empty }: { head: ReactNode[]; children: ReactNode; className?: string; empty?: ReactNode }) {
  return (
    <div className={cn("-mx-5 overflow-x-auto px-5", className)}>
      <table className="w-full min-w-[560px] text-left text-sm">
        <thead>
          <tr className="border-b border-ink-line text-[11px] uppercase tracking-wider text-muted">
            {head.map((h, i) => (
              <th key={i} className="whitespace-nowrap px-2 pb-2 font-medium first:pl-0 last:pr-0">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-ink-line/60">{children}</tbody>
      </table>
      {empty}
    </div>
  );
}

export function Td({ children, className }: { children?: ReactNode; className?: string }) {
  return <td className={cn("whitespace-nowrap px-2 py-2.5 first:pl-0 last:pr-0", className)}>{children}</td>;
}

export function EmptyRow({ children }: { children: ReactNode }) {
  return <div className="py-8 text-center text-sm text-muted">{children}</div>;
}
