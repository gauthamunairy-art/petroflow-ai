'use client';

import React, { useEffect } from 'react';
import { usePFStore } from '@/lib/pfStore';

export function ThemeSync({ children }: { children: React.ReactNode }) {
  const theme = usePFStore((s) => s.theme);
  const setTheme = usePFStore((s) => s.setTheme);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem('petroflow-theme');
      if (saved === 'light' || saved === 'dark') {
        setTheme(saved);
      }
    } catch {
      // ignore storage errors
    }
  }, [setTheme]);

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-theme', theme);
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      window.localStorage.setItem('petroflow-theme', theme);
    } catch {
      // ignore
    }
  }, [theme]);

  return <>{children}</>;
}
