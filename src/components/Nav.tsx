"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/", label: "Home" },
  { href: "/tasks", label: "Tasks" },
  { href: "/brief", label: "Brief" },
  { href: "/insights", label: "Insights" },
  { href: "/recurrences", label: "Repeats" },
  { href: "/settings", label: "Settings" }
];

export function Nav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Main" className="flex flex-1 flex-wrap items-center gap-1.5">
      {LINKS.map((link) => {
        const active = link.href === "/" ? pathname === "/" : pathname === link.href || pathname.startsWith(`${link.href}/`);
        return (
          <Link
            key={link.href}
            href={link.href}
            aria-current={active ? "page" : undefined}
            className={`border-2 px-2.5 py-1 text-xs font-bold uppercase tracking-wide transition-all duration-100 sm:text-sm ${
              active
                ? "translate-x-[2px] translate-y-[2px] border-ink bg-ink text-paper"
                : "border-transparent text-ink/70 hover:border-ink hover:bg-lemon hover:text-ink hover:shadow-[2px_2px_0_0_#111]"
            }`}
          >
            {link.label}
          </Link>
        );
      })}
    </nav>
  );
}
