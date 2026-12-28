// Everything the Lists page shows: what was sent to the user and is not finished,
// their own lists, what they sent that is not finished, and the household's.
import { createHash } from "node:crypto";

import { activeSent, listInbox, listSent } from "@/sending/sent";

import { listHouseholdLists, listLists } from "./lists";

/** The four sections, and a stamp that changes whenever any of them does. */
export async function listsOverview(userId: string) {
  const [received, mine, sent, household] = await Promise.all([
    listInbox(userId, activeSent),
    listLists(userId),
    listSent(userId, activeSent),
    listHouseholdLists(userId),
  ]);
  const overview = { received, mine, sent, household };
  const stamp = createHash("sha256").update(JSON.stringify(overview)).digest("base64url");
  return { ...overview, stamp };
}
