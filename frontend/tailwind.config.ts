import type { Config } from "tailwindcss";

const config: Config = {
  darkMode: "class",
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        canvas: "#070B12",
        panel: "#0F1623",
        elevated: "#131C2E",
        accent: "#38BDF8",
        emerald: { DEFAULT: "#10B981" },
        amber: { DEFAULT: "#F59E0B" },
        rose: { DEFAULT: "#F43F5E" },
      },
      fontFamily: {
        sans: ["var(--font-sans)", "system-ui", "-apple-system", "Segoe UI", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
      },
    },
  },
  plugins: [],
};

export default config;
