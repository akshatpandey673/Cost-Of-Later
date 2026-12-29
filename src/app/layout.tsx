import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";
import { Nav } from "@/components/Nav";

export const metadata: Metadata = {
  title: "LATER — stop waiting, start doing",
  description: "Know what waiting costs. Do the next right thing."
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen">
        <header className="sticky top-0 z-40 border-b-[3px] border-ink bg-paper/95 backdrop-blur-sm">
          <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3">
            <Link href="/" className="group inline-flex shrink-0 items-center" aria-label="LATER home">
              <span className="border-[3px] border-ink bg-lemon px-2.5 py-1 font-display text-xl uppercase leading-none tracking-tight shadow-brutal-sm transition-transform duration-100 group-hover:-rotate-2">
                LATER
              </span>
            </Link>
            <Nav />
          </div>
        </header>
        <main className="mx-auto max-w-5xl px-4 py-6 sm:py-8">{children}</main>
        <footer className="mx-auto max-w-5xl px-4 pb-8 pt-2 text-center">
          <p className="font-hand text-lg text-ink/50">waiting costs more than doing.</p>
        </footer>
      </body>
    </html>
  );
}
