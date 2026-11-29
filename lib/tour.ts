/**
 * /tour: the six screens, in order. One idea each: a headline and a real screenshot of the app (phone size, from the sample
 * athlete and coach). The screenshots are in public/tour; tools/tour (see the comment in app/tour/page.tsx) says how they are
 * made. Rules (Davis): no competitor names, no market numbers, nothing the app can't show on screen.
 */
export type TourImage = { src: string; width: number; height: number; alt: string };
export type TourScreen = { id: string; headline: string; images: TourImage[]; /** A tall screenshot gets more height on a phone. */ tall?: boolean; /** Drawn live from the sample data (the screenshot in `images` is the no-script fallback). */ live?: "progress" };

export const TOUR_SCREENS: readonly TourScreen[] = [
  { id: "programs", headline: "Programs are now free. Progress is the product.", images: [{ src: "/tour/plan.webp", width: 780, height: 1357, alt: "A week of a training plan: Monday's Upper A with its first exercises" }] },
  { id: "say-it", headline: "Say it. It's logged.", images: [{ src: "/tour/say.webp", width: 780, height: 1688, alt: "A workout typed as \"bench 185x8 190x6 195x4\", turned into a Bench day with Start logging" }] },
  { id: "your-ai", headline: "Tell your AI. Atlas remembers.", images: [{ src: "/tour/ai.webp", width: 780, height: 1560, alt: "Connect your AI: a connection that says Connected, last used just now" }] },
  { id: "stronger", headline: "See yourself get stronger.", tall: true, live: "progress", images: [{ src: "/tour/progress.webp", width: 780, height: 1890, alt: "Bench Press up 33% in estimated one-rep max, the chart, and a heatmap of every training day" }] },
  {
    id: "coach",
    headline: "Coach every client from one screen.",
    images: [
      { src: "/tour/dashboard.webp", width: 780, height: 1688, alt: "A coach's dashboard: every client, this week's sessions and a month of training at a glance" },
      { src: "/tour/report.webp", width: 780, height: 1552, alt: "A client's four-week progress report: sessions completed, lifts improved, total volume" },
    ],
  },
  { id: "ai-first", headline: "Built for your AI from day one.", images: [] },
];

/** The last screen's two buttons. */
export const TOUR_ENDING = [
  { label: "Look around", href: "/demo" },
  { label: "Train with it", href: "/start" },
] as const;
