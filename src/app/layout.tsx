import type { CSSProperties } from "react";
import type { Metadata } from "next";
import { IBM_Plex_Mono, Syne } from "next/font/google";
import { TooltipProvider } from "@/components/ui/tooltip";
import "./globals.css";

const syne = Syne({
  variable: "--font-sans",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
});

const plexMono = IBM_Plex_Mono({
  variable: "--font-mono",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
});

export const metadata: Metadata = {
  title: "Pulse Desk — Exness Multi-Strategy Terminal",
  description:
    "Connect Exness demo or real MT5, backtest scalping bots on gold/crypto/FX, lock the winner, and manage smart TP/SL.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${syne.variable} ${plexMono.variable} dark h-full antialiased`}
      style={
        {
          ["--font-heading" as string]: "var(--font-sans)",
        } as CSSProperties
      }
    >
      <body className="min-h-full flex flex-col font-sans">
        <TooltipProvider>{children}</TooltipProvider>
      </body>
    </html>
  );
}
