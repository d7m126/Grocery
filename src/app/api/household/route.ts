// What the household page and the pages of its lists call in the background, as
// /api/shopping is for sent lists.
import type { NextRequest } from "next/server";

import { householdOf, householdOverview } from "@/household/household";
import { answer, markRequest, signedIn } from "@/lib/api";
import { getHouseholdList, markHouseholdItem } from "@/lists/lists";

/** With `id`, one list; without, a stamp of the household page. */
export function GET(request: NextRequest) {
  const id = request.nextUrl.searchParams.get("id");
  return signedIn(async (userId) => {
    if (id === null) return answer({ stamp: (await householdOverview(userId)).stamp });
    const list = await getHouseholdList(userId, id);
    return answer({
      list: list && {
        version: list.version,
        stamp: list.stamp,
        marks: Object.fromEntries(
          list.items.flatMap((item) => (item.mark ? [[item.id, item.mark]] : [])),
        ),
      },
    });
  }, request);
}

/** Marks an item. */
export function POST(request: NextRequest) {
  return markRequest(request, async (userId, { listId, itemId, mark, order }) => {
    const householdId = await householdOf(userId);
    if (!householdId) return "gone";
    return markHouseholdItem({ userId, householdId }, listId, itemId, mark, order);
  });
}
