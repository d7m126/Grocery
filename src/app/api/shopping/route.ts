// What the pages of received and sent lists call in the background. Not server
// actions: those run one at a time and cannot be given up, so one slow answer
// in a shop would hold up every tap after it.
import type { NextRequest } from "next/server";

import { answer, markRequest, signedIn } from "@/lib/api";
import { listsOverview } from "@/lists/overview";
import { viewStamp } from "@/sending/sent";
import { getShopping, markItem } from "@/sending/shopping";

/**
 * With `id`, one list; without, a stamp of the whole view. The view "lists" is
 * the Lists page, which has no single lists here.
 */
export function GET(request: NextRequest) {
  const view = request.nextUrl.searchParams.get("view");
  if (view === "lists") {
    return signedIn(
      async (userId) => answer({ stamp: (await listsOverview(userId)).stamp }),
      request,
    );
  }
  const side = view === "sent" ? "sent" : "inbox";
  const id = request.nextUrl.searchParams.get("id");
  return signedIn(
    async (userId) =>
      answer(
        id === null
          ? { stamp: await viewStamp(userId, side) }
          : { list: await getShopping(userId, id, side) },
      ),
    request,
  );
}

/** Marks an item. */
export function POST(request: NextRequest) {
  return markRequest(request, (userId, { listId, itemId, mark, order }) =>
    markItem(userId, listId, itemId, mark, order),
  );
}
