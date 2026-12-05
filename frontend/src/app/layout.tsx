import type { Metadata } from "next"
import { Inter } from "next/font/google"
import "./globals.css"

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" })

export const metadata: Metadata = {
  title: "PetroFlow AI — Reservoir Simulation Dashboard",
  description: "Upstream oil & gas reservoir simulation, surrogate optimization, and field development planning.",
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en" className="h-full">
      <body className={`${inter.variable} h-full antialiased`}>
        {children}
      </body>
    </html>
  )
}
