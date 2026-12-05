import type { Metadata } from "next"
import { Plus_Jakarta_Sans } from "next/font/google"
import { JetBrains_Mono } from "next/font/google"
import "./globals.css"

const plusJakarta = Plus_Jakarta_Sans({ subsets: ["latin"], variable: "--font-plus-jakarta" })
const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains-mono",
})

export const metadata: Metadata = {
  title: "PetroFlow AI — Reservoir Simulation Workstation",
  description:
    "Upstream oil & gas reservoir simulation, surrogate optimization, and field development planning workstation.",
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en" className="min-h-screen overflow-x-hidden bg-background text-foreground">
      <body
        className={`${plusJakarta.variable} ${jetbrainsMono.variable} min-h-screen overflow-x-hidden bg-background text-foreground antialiased`}
      >
        {children}
      </body>
    </html>
  )
}
