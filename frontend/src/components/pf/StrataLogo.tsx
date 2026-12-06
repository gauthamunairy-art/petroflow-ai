'use client';

import React from 'react';

interface StrataLogoProps {
  size?: number;
  className?: string;
}

/**
 * Signature PetroFlow AI brand mark — rounded square with wavy sedimentary strata lines.
 * Automatically adapts to Obsidian Gold (champagne fill + ink strata) and Daylight (green fill + white strata).
 */
export function StrataLogo({ size = 32, className = '' }: StrataLogoProps) {
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-[9px] bg-flow text-on-flow select-none ${className}`}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <svg
        width={Math.round(size * 0.72)}
        height={Math.round(size * 0.72)}
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path
          d="M2.5 7.5C6.2 5.2 9.4 5.2 12.2 7.2C15.1 9.2 18.2 9.2 21.5 6.8"
          stroke="currentColor"
          strokeWidth="2.1"
          strokeLinecap="round"
        />
        <path
          d="M2.5 12.4C6.0 10.2 9.6 10.6 12.3 12.5C15.2 14.5 18.3 14.3 21.5 11.9"
          stroke="currentColor"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeOpacity="0.82"
        />
        <path
          d="M2.5 17.2C6.4 15.1 9.5 15.6 12.4 17.3C15.3 19.0 18.4 18.9 21.5 16.7"
          stroke="currentColor"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeOpacity="0.58"
        />
      </svg>
    </span>
  );
}

/** Subtle sedimentary strata background accent for hero and CTA banners */
export function StrataBackdrop({ className = '' }: { className?: string }) {
  return (
    <svg
      className={`pointer-events-none absolute inset-0 h-full w-full ${className}`}
      viewBox="0 0 1440 420"
      preserveAspectRatio="none"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M-40 120C220 68 480 175 740 126C1000 78 1220 156 1480 96"
        stroke="currentColor"
        strokeWidth="1"
        strokeOpacity="0.14"
      />
      <path
        d="M-40 176C250 132 510 220 770 172C1020 126 1250 202 1480 148"
        stroke="currentColor"
        strokeWidth="1"
        strokeOpacity="0.10"
      />
      <path
        d="M-40 240C280 198 520 278 780 232C1040 186 1260 264 1480 212"
        stroke="currentColor"
        strokeWidth="1"
        strokeOpacity="0.08"
      />
      <path
        d="M-40 310C260 272 540 342 800 296C1060 250 1270 322 1480 274"
        stroke="currentColor"
        strokeWidth="1"
        strokeOpacity="0.06"
      />
    </svg>
  );
}
