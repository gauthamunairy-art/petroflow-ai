/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: ["class"],
  content: [
    "./src/app/**/*.{ts,tsx}",
    "./src/components/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        // Surface levels
        canvas:    "#06090e",
        panel:     "#0b1119",
        surface:   "#111827",
        overlay:   "#1a2436",
        // Brand
        cyan:      "#4cc9d7",
        "cyan-dim": "rgba(76,201,215,0.12)",
        // Engineering series — PRMS convention colours
        oil:       "#66d49a",   // green
        water:     "#38bdf8",   // blue
        gas:       "#fb923c",   // orange-red
        pressure:  "#a78bfa",   // violet
        // Status
        success:   "#66d49a",
        warning:   "#f0bd63",
        danger:    "#ff756f",
        // Borders
        line:      "rgba(170,195,215,0.12)",
        "line-strong": "rgba(170,195,215,0.22)",
        // Legacy aliases kept for components not yet migrated
        "accent-cyan":    "#38BDF8",
        "accent-emerald": "#10B981",
        "accent-amber":   "#F59E0B",
        "accent-rose":    "#F43F5E",
        "glass-border":   "rgba(148,163,184,0.14)",
      },
      fontFamily: {
        sans: ["var(--font-plus-jakarta)", "system-ui", "sans-serif"],
        mono: ["var(--font-jetbrains-mono)", "ui-monospace", "monospace"],
      },
      boxShadow: {
        panel: "0 20px 55px rgba(0,0,0,0.35)",
        glow:  "0 0 70px rgba(76,201,215,0.09)",
      },
      keyframes: {
        "accordion-down": {
          from: { height: "0" },
          to:   { height: "var(--radix-accordion-content-height)" },
        },
        "accordion-up": {
          from: { height: "var(--radix-accordion-content-height)" },
          to:   { height: "0" },
        },
        "spin-slow": {
          to: { transform: "rotate(360deg)" },
        },
        "fade-in": {
          from: { opacity: "0", transform: "translateY(6px)" },
          to:   { opacity: "1", transform: "translateY(0)" },
        },
      },
      animation: {
        "accordion-down": "accordion-down 0.2s ease-out",
        "accordion-up":   "accordion-up 0.2s ease-out",
        "spin-slow":      "spin-slow 18s linear infinite",
        "fade-in":        "fade-in 0.25s ease-out",
      },
    },
  },
  plugins: [],
}
