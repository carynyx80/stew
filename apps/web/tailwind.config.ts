import type { Config } from "tailwindcss";

export default {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}", "./lib/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: { DEFAULT: "#0A0A0A", 2: "#121410", 3: "#1A1D16", 4: "#24281F", line: "#2A2E24" },
        paper: { DEFAULT: "#FFFFFF", 2: "#F7F8F2", line: "#E6E8DE" },
        lemon: { DEFAULT: "#D4FF3A", light: "#E8FF8A", dark: "#A8CC1F" },
        loss: "#EA3943",
        muted: { DEFAULT: "#8A8F80", dark: "#5C6155" },
      },
      fontFamily: {
        display: ["var(--font-display)", "system-ui", "sans-serif"],
        sans: ["var(--font-sans)", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "monospace"],
      },
      boxShadow: {
        glow: "0 0 40px rgba(212,255,58,0.35)",
        "glow-sm": "0 0 16px rgba(212,255,58,0.35)",
      },
      letterSpacing: { tightest: "-0.06em" },
    },
  },
  plugins: [],
} satisfies Config;
