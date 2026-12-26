// How the counts for the tabs travel. Shared with the browser.

/** What waits for the user's answer, by the tab whose page lists it. */
export type Counts = { inbox: number; household: number; profile: number };

export const noCounts: Counts = { inbox: 0, household: 0, profile: 0 };

/**
 * A request with this header asks for the counts along with what it is for; the
 * answer has them in the same header.
 */
export const COUNTS_HEADER = "x-waiting";

export const writeCounts = ({ inbox, household, profile }: Counts) =>
  `${inbox},${household},${profile}`;

export function readCounts(value: string | null): Counts | null {
  if (!value) return null;
  const [inbox, household, profile] = value.split(",").map(Number);
  return { inbox, household, profile };
}
