import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Logo } from "@/components/athlete/Logo";
import { WELCOME_CHOICES } from "@/lib/welcome";

export const metadata: Metadata = { title: "Welcome to Atlas", robots: { index: false, follow: false } };

/**
 * /welcome: the one link Davis sends. A headline and three choices, nothing else: it fits one phone screen.
 * Public, never redirected to, and a signed-in visitor sees it too.
 */
export default function WelcomePage() {
  return (
    <main className="mx-auto flex min-h-[100svh] w-full max-w-5xl flex-col px-5 pb-8 pt-6 sm:px-8">
      <Logo />
      <div className="flex flex-1 flex-col justify-center py-8">
        <h1 className="font-display text-[44px] leading-[1.04] text-ink sm:text-[64px]">Try Atlas three ways.</h1>
        <ul className="mt-9 flex flex-col gap-3 sm:mt-12 sm:flex-row">
          {WELCOME_CHOICES.map((c, i) => (
            <li key={c.href} className="sm:flex-1">
              <Link
                href={c.href}
                className={
                  i === 1
                    ? "press flex min-h-[72px] w-full items-center justify-between gap-3 rounded-2xl bg-dusk-button px-6 text-[19px] font-semibold text-dusk-button-text hover:bg-dusk-button/90"
                    : "press flex min-h-[72px] w-full items-center justify-between gap-3 rounded-2xl border border-line-strong px-6 text-[19px] font-semibold text-ink hover:bg-ink/5"
                }
              >
                {c.label}
                <ArrowRight aria-hidden className="h-5 w-5 shrink-0" />
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </main>
  );
}
