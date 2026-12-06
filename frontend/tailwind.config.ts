import type { Config } from 'tailwindcss';

const config: Config = {
  darkMode: ['class', '[data-theme="dark"]'],
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        basin: 'var(--c-basin)',
        panel: 'var(--c-panel)',
        raised: 'var(--c-raised)',
        hover: 'var(--c-hover)',
        line: 'var(--c-line)',
        'line-strong': 'var(--c-line-strong)',
        ink: 'var(--c-ink)',
        slate: 'var(--c-slate)',
        muted: 'var(--c-muted)',
        flow: 'var(--c-flow)',
        'flow-soft': 'var(--c-flow-soft)',
        'on-flow': 'var(--c-on-flow)',
        gold: 'var(--c-gold)',
        water: 'var(--c-water)',
        gas: 'var(--c-gas)',
        fault: 'var(--c-fault)',
        stage: 'var(--c-stage)',
      },
      fontFamily: {
        display: ['var(--font-display)', 'system-ui', 'sans-serif'],
        sans: ['var(--font-sans)', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['var(--font-mono)', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      borderRadius: {
        shell: 'var(--r-shell)',
        panel: 'var(--r-panel)',
        nested: 'var(--r-nested)',
        data: 'var(--r-data)',
      },
    },
  },
  plugins: [],
};

export default config;
