import type { Metadata } from 'next';
import './globals.css';
import { ThemeSync } from '@/components/pf/ThemeSync';

export const metadata: Metadata = {
  title: 'PetroFlow AI — Agentic Subsurface Simulation & Field Development',
  description:
    'Agent-driven upstream oil & gas reservoir simulation, 3D subsurface modeling, ES-MDA history matching, forecasting, and field development planning.',
};

const themeInitScript = `
(function() {
  try {
    var t = localStorage.getItem('petroflow-theme');
    var theme = (t === 'light' || t === 'dark') ? t : 'dark';
    document.documentElement.setAttribute('data-theme', theme);
    if (theme === 'dark') document.documentElement.classList.add('dark');
    else document.documentElement.classList.remove('dark');
  } catch (e) {}
})();
`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="dark" className="dark" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:wght@600;700&family=Geist:wght@400;500;600;700&family=Geist+Mono:wght@400;500;600&display=swap"
          rel="stylesheet"
        />
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="bg-basin text-ink font-sans antialiased selection:bg-flow/25 selection:text-ink">
        <ThemeSync>{children}</ThemeSync>
      </body>
    </html>
  );
}
