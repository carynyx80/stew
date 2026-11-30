import Image from "next/image";
import clsx from "clsx";

/**
 * STEWRA brand logo. The mark is a lemon "S" with an upward arrow on a black rounded tile.
 * - variant "mark": icon only
 * - variant "full": icon + STEWRA wordmark
 * `tone` controls wordmark colour: "dark" = black text (for white backgrounds), "light" = white text.
 */
export function Logo({
  variant = "full",
  size = 32,
  tone = "light",
  glow = false,
  className,
  priority,
}: {
  variant?: "mark" | "full";
  size?: number;
  tone?: "light" | "dark";
  glow?: boolean;
  className?: string;
  priority?: boolean;
}) {
  return (
    <span className={clsx("inline-flex items-center gap-2.5 select-none", className)}>
      <Image
        src="/logo-mark.png"
        alt="STEWRA"
        width={size}
        height={size}
        priority={priority}
        className={clsx("shrink-0 rounded-[22%] bg-ink", glow && "shadow-glow-sm")}
        style={{ width: size, height: size }}
      />
      {variant === "full" && (
        <span
          className={clsx("font-display font-bold uppercase tracking-tight leading-none", tone === "dark" ? "text-ink" : "text-white")}
          style={{ fontSize: Math.round(size * 0.56) }}
        >
          STEWRA
        </span>
      )}
    </span>
  );
}
