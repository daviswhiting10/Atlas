/* eslint-disable @next/next/no-img-element -- the screenshots are already sized WebP files in public/tour: no optimizer round trip. */
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Logo } from "@/components/athlete/Logo";
import { TourLive } from "@/components/tour/TourLive";
import { TOUR_ENDING, TOUR_SCREENS } from "@/lib/tour";
import { tourProgressData } from "@/lib/tour-live";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Welcome to Atlas", robots: { index: false, follow: false } };

/**
 * /welcome, public: the product in six screens (the tour; /tour redirects here). One idea each, large type, a real screenshot of the app beside it (phone size).
 * No client code: the page is static, the images are lazy (the first one loads at once) and about 210 KB in all.
 * To remake the screenshots: sign in to a build of main as the sample athlete and coach at 390 px, shoot Plan, Progress,
 * Today with the box and its sheet, You with Connect your AI open, the coach's Dashboard and a block report, crop the
 * demo header and bottom bar, save as 780 px wide WebP into public/tour (names in lib/tour.ts).
 */
export default function WelcomePage() {
  const live = tourProgressData();
  return (
    <div className="bg-bone">
      {/* The two ways in are always up here, so nobody has to scroll to the end. */}
      <header className="sticky top-0 z-30 mt-[calc(env(safe-area-inset-top,0px)_*_-1)] pt-[env(safe-area-inset-top,0px)] border-b border-line/60 bg-bone/90 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-2 px-5 sm:px-8">
          <Link href="/" aria-label="Atlas home" className="flex min-h-11 items-center">
            <Logo />
          </Link>
          <nav aria-label="Ways in" className="flex items-center gap-1">
            {TOUR_ENDING.map((b, k) => (
              <Link
                key={b.href}
                href={b.href}
                className={cn(
                  "press flex min-h-11 items-center rounded-full px-3.5 text-[14px] font-semibold",
                  k === 1 ? "bg-dusk-button text-dusk-button-text hover:bg-dusk-button/90" : "text-ink-soft hover:text-ink"
                )}
              >
                {b.label}
              </Link>
            ))}
          </nav>
        </div>
      </header>
      <main>
        {TOUR_SCREENS.map((s, i) => (
          <section key={s.id} aria-labelledby={`tour-${s.id}`} className="mx-auto grid min-h-[calc(100svh-4rem)] max-w-6xl content-center gap-7 px-5 py-8 sm:px-8 lg:grid-cols-[1.15fr_1fr] lg:items-center lg:gap-14">
            <div>
              <h2 id={`tour-${s.id}`} className="font-display text-[40px] leading-[1.03] text-ink sm:text-[56px] lg:text-[72px]">
                {s.headline}
              </h2>
              {s.images.length === 0 && (
                <div className="mt-9 flex flex-col gap-3 sm:flex-row">
                  {TOUR_ENDING.map((b, k) => (
                    <Link
                      key={b.href}
                      href={b.href}
                      className={cn(
                        "press flex min-h-[64px] items-center justify-between gap-3 rounded-2xl px-6 text-[18px] font-semibold sm:min-w-[220px]",
                        k === 1 ? "bg-dusk-button text-dusk-button-text hover:bg-dusk-button/90" : "border border-line-strong text-ink hover:bg-ink/5"
                      )}
                    >
                      {b.label}
                      <ArrowRight aria-hidden className="h-5 w-5 shrink-0" />
                    </Link>
                  ))}
                </div>
              )}
            </div>
            {s.live === "progress" && <div className="flex items-center justify-center"><TourLive data={live} fallbackSrc={s.images[0].src} className="h-[60svh] lg:h-[min(80svh,760px)]" /></div>}
            {s.images.length > 0 && !s.live && (
              <div className="flex items-center justify-center gap-3 lg:gap-5">
                {s.images.map((im) => (
                  <img
                    key={im.src}
                    src={im.src}
                    width={im.width}
                    height={im.height}
                    alt={im.alt}
                    loading={i === 0 ? "eager" : "lazy"}
                    fetchPriority={i === 0 ? "high" : "auto"}
                    decoding="async"
                    className={cn(
                      "w-auto rounded-[26px] border border-line-strong shadow-2xl",
                      s.images.length > 1 ? "h-[38svh] lg:h-[min(72svh,660px)]" : s.tall ? "h-[60svh] lg:h-[min(80svh,760px)]" : "h-[50svh] lg:h-[min(76svh,720px)]"
                    )}
                  />
                ))}
              </div>
            )}
          </section>
        ))}
      </main>
    </div>
  );
}
