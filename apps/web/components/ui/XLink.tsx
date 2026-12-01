import clsx from "clsx";
import { X_URL } from "@/lib/social";

/** The X (formerly Twitter) logo mark. */
export function XIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor" className={className}>
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231 5.45-6.231Zm-1.161 17.52h1.833L7.084 4.126H5.117L17.083 19.77Z" />
    </svg>
  );
}

/**
 * Link to STEWRA on X, as an icon button.
 * tone "dark" = black icon for white backgrounds, "light" = light icon for the dark app.
 */
export function XLink({
  tone = "light",
  size = "md",
  label,
  className,
}: {
  tone?: "light" | "dark";
  size?: "sm" | "md";
  /** Optional visible text next to the icon */
  label?: string;
  className?: string;
}) {
  return (
    <a
      href={X_URL}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="STEWRA on X"
      title="Follow STEWRA on X"
      className={clsx(
        "inline-flex items-center justify-center gap-2 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lemon/60",
        size === "sm" ? "h-8 min-w-8 px-2" : "h-10 min-w-10 px-2.5",
        tone === "dark" ? "text-ink hover:bg-ink hover:text-lemon" : "text-paper/80 hover:bg-ink-3 hover:text-lemon",
        className,
      )}
    >
      <XIcon className={size === "sm" ? "h-3.5 w-3.5" : "h-4 w-4"} />
      {label ? <span className="text-sm font-medium">{label}</span> : null}
    </a>
  );
}
