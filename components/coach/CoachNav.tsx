"use client";

import { SheetLock } from "@/components/ui/sheet-lock";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ClipboardPen, LayoutGrid, MoreHorizontal, Users, X } from "lucide-react";
import { HeaderActions } from "@/components/nav/HeaderActions";
import { signOutToLogin } from "@/lib/sign-out";
import { useTabSwitch } from "@/components/nav/useTabSwitch";
import { useRegisterChrome } from "@/components/mode/context";
import { cn } from "@/lib/utils";
import { useEscape } from "@/hooks/use-escape";

/**
 * The Dashboard is the landing (every client at a glance); logging is one tap away. Items with an
 * icon are phone tabs; the rest sit behind More. Programs is in More: a plan is
 * assigned from the client's page, which also links to the library.
 */
const ITEMS = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutGrid },
  { href: "/log", label: "Log session", icon: ClipboardPen },
  { href: "/clients", label: "Roster", icon: Users },
  { href: "/programs", label: "Programs" },
  { href: "/exercises", label: "Exercises" },
  { href: "/intake", label: "Intake" },
] as const;

/** Phones get the most-used sections as tabs; the rest (and Settings, Sign out) sit behind "More".
 *  The coach's own training is the Me side of the toggle in the header, not a tab. */
const TABS = ITEMS.filter((i) => "icon" in i) as unknown as Array<{ href: string; label: string; icon: typeof Users }>;
const MORE: Array<{ href: string; label: string }> = [...ITEMS.filter((i) => !("icon" in i)), { href: "/settings", label: "Settings" }];

export function CoachNav({ demo = false, preview }: { demo?: boolean; /** Drawn as the optimistic shell while this side loads: as if on this path. */ preview?: string }) {
  const real = usePathname();
  const pathname = preview ?? real;
  useRegisterChrome(preview ? {} : { demo });
  const [more, setMore] = useState(false);
  useEscape(more, () => setMore(false));
  const isActive = useCallback((href: string) => pathname === href || pathname.startsWith(href + "/"), [pathname]);
  const { onClick, chosen } = useTabSwitch(pathname, isActive);

  useEffect(() => setMore(false), [pathname]);

  return (
    <>
      <header className="sticky top-0 z-30 mt-[calc(env(safe-area-inset-top,0px)_*_-1)] pt-[env(safe-area-inset-top,0px)] border-b border-line bg-bone/80 backdrop-blur-xl">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-4 px-4 sm:px-8 md:h-16">

          <nav className="no-scrollbar hidden min-w-0 items-center gap-1 overflow-x-auto rounded-full border border-line bg-paper/80 p-1 md:flex" aria-label="Main">
            {ITEMS.map(({ href, label }) => (
              <Link
                key={href}
                href={href}
                // The whole screen is fetched ahead (a plain link only gets its layout): the tab is then there when tapped.
                prefetch
                onClick={(e) => onClick(e, href)}
                aria-current={chosen(href) ? "page" : undefined}
                className={cn(
                  "press whitespace-nowrap rounded-full px-3.5 py-1.5 text-sm font-medium",
                  chosen(href) ? "bg-dusk-selected text-dusk-selected-text" : "text-ink-soft hover:bg-ink/5 hover:text-ink"
                )}
              >
                {label}
              </Link>
            ))}
          </nav>

          <HeaderActions side="coach" demo={demo} isCoach />
        </div>
      </header>

      <nav data-bottom-nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-paper/90 backdrop-blur-xl md:hidden" style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)" }}>
        <div className="mx-auto flex max-w-md">
          {TABS.map(({ href, label, icon: Icon }) => {
            const active = chosen(href);
            return (
              <Link
                key={href}
                href={href}
                // Each tab's whole screen is fetched ahead, like the athlete tabs, so a tap after the page has settled is instant.
                prefetch
                onClick={(e) => onClick(e, href)}
                aria-current={active ? "page" : undefined}
                className={cn("press flex flex-1 flex-col items-center gap-1 pb-2 pt-2.5 text-[11px] font-medium", active ? "text-signal" : "text-ink-mute")}
              >
                <Icon className="h-[22px] w-[22px]" strokeWidth={active ? 2.4 : 1.8} />
                {label}
              </Link>
            );
          })}
          <button
            type="button"
            onClick={() => setMore(true)}
            className={cn("press flex flex-1 flex-col items-center gap-1 pb-2 pt-2.5 text-[11px] font-medium", MORE.some((m) => isActive(m.href)) ? "text-signal" : "text-ink-mute")}
          >
            <MoreHorizontal className="h-[22px] w-[22px]" />
            More
          </button>
        </div>
      </nav>

      {more && (
        <div className="fade-in fixed inset-0 z-50 flex items-end bg-night/40 backdrop-blur-sm md:hidden" onClick={() => setMore(false)}>
          <SheetLock />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="More"
            onClick={(e) => e.stopPropagation()}
            className="sheet-up w-full rounded-t-2xl bg-bone p-5"
            style={{ paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 20px)" }}
          >
            <div className="flex items-center justify-between">
              <p className="eyebrow">More</p>
              <button type="button" onClick={() => setMore(false)} aria-label="Close" className="press flex h-9 w-9 items-center justify-center rounded-full bg-ink/5 text-ink-soft">
                <X className="h-4 w-4" />
              </button>
            </div>
            <ul className="mt-2 divide-y divide-line">
              {MORE.map((m) => (
                <li key={m.href}>
                  <Link href={m.href} className={cn("press block py-3.5 text-[15px] font-medium", isActive(m.href) ? "text-signal" : "text-ink")}>
                    {m.label}
                  </Link>
                </li>
              ))}
              <li>
                <button type="button" onClick={() => void signOutToLogin()} className="press block w-full py-3.5 text-left text-[15px] font-medium text-ink-soft">
                  Sign out
                </button>
              </li>
            </ul>
          </div>
        </div>
      )}
    </>
  );
}
