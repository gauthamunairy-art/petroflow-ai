import type { Metadata, Viewport } from "next"
import { JetBrains_Mono, Plus_Jakarta_Sans } from "next/font/google"
import "./globals.css"

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: "--font-plus-jakarta",
  display: "swap",
})
const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains-mono",
  display: "swap",
})

export const metadata: Metadata = {
  title: "PetroFlow AI — Reservoir Simulation Workstation",
  description:
    "Evidence-first upstream reservoir engineering: OPM Flow simulation, uncertainty analysis, " +
    "field development planning.",
  keywords: ["reservoir simulation", "OPM Flow", "petroleum engineering", "field development plan"],
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#06090e",
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <body
        className={`${plusJakarta.variable} ${jetbrainsMono.variable} min-h-screen bg-canvas text-foreground antialiased`}
      >
        {children}
      </body>
    </html>
  )
}
