import type { Metadata } from "next";
import Link from "next/link";
import { Logo } from "@/components/athlete/Logo";
import { CoachSignup } from "@/components/athlete/CoachSignup";

export const metadata: Metadata = { title: "Coach on Atlas" };

export default function CoachStartPage() {
  return (
    <div className="min-h-screen bg-bone">
      <header className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5 sm:h-20 sm:px-8">
        <Link href="/" aria-label="Atlas home" className="flex min-h-11 items-center">
          <Logo />
        </Link>
        <Link href="/login" className="press inline-flex min-h-11 items-center rounded-full px-3 text-sm font-medium text-ink-soft hover:text-ink">
          Sign in
        </Link>
      </header>
      <main className="mx-auto max-w-6xl px-5 pb-20 pt-4 sm:px-8 sm:pt-8">
        <CoachSignup />
      </main>
    </div>
  );
}
