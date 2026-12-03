/**
 * Starting a plan on a client's Plan tab: three rows (Describe it, Use one of my programs, Import a file). Opening one
 * opens it in place and closes the others. "atlas" is Describe it; "own" is the library; "import" is the file importer.
 *
 * Pure: no I/O.
 */

export type Door = "import" | "own" | "atlas";
export const DOORS: readonly Door[] = ["import", "own", "atlas"];

/** Tapping a row: opens it and closes whichever was open; tapping the open one closes it. */
export const toggleDoor = (open: Door | null, door: Door): Door | null => (open === door ? null : door);

/** The page's ?tab= can ask for a door: the importer, or the Atlas form. */
export function initialDoor(tab: string | null | undefined): Door | null {
  if (tab === "import") return "import";
  if (tab === "build") return "atlas";
  return null;
}
