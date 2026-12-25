// What the pages of received and sent lists call in the background. Not server
// actions: those run one at a time and cannot be given up, so one slow answer
// in a shop would hold up every tap after it.
import { NextResponse, type NextRequest } from "next/server";

import { getCurrentUser } from "@/auth/session";
import { isId } from "@/lists/lists";
import { viewStamp } from "@/sending/sent";
import { getShopping, markItem } from "@/sending/shopping";

// Far more than a mark needs.
const MAX_BODY_BYTES = 2048;

const answer = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

async function signedIn(work: (userId: string) => Promise<NextResponse>) {
  try {
    const user = await getCurrentUser();
    if (!user || user.name === null) return answer({}, 401);
    return await work(user.id);
  } catch (error) {
    console.error("A shopping request failed:", error);
    return answer({}, 503);
  }
}

/**
 * The body, or null if it is longer than `limit`. Counted as it arrives, because
 * the Content-Length header may be missing.
 */
async function readBody(request: NextRequest, limit: number) {
  const reader = request.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > limit) {
      void reader.cancel().catch(() => {});
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

const parse = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

/** With `id`, one list; without, a stamp of the whole view. */
export function GET(request: NextRequest) {
  const side = request.nextUrl.searchParams.get("view") === "sent" ? "sent" : "inbox";
  const id = request.nextUrl.searchParams.get("id");
  return signedIn(async (userId) =>
    answer(
      id === null
        ? { stamp: await viewStamp(userId, side) }
        : { list: await getShopping(userId, id, side) },
    ),
  );
}

/** Marks an item. */
export async function POST(request: NextRequest) {
  // Another site cannot send this type without being allowed to.
  if (request.headers.get("content-type") !== "application/json") return answer({}, 415);
  // The body of someone who is not signed in is never read.
  return signedIn(async (userId) => {
    const text = await readBody(request, MAX_BODY_BYTES);
    if (text === null) return answer({}, 413);
    const { listId, itemId, mark, client, seq } = (parse(text) ?? {}) as Record<string, unknown>;
    if (
      typeof listId !== "string" ||
      typeof itemId !== "string" ||
      (mark !== null && mark !== "bought" && mark !== "unavailable") ||
      typeof client !== "string" ||
      !isId(client) ||
      !Number.isInteger(seq) ||
      (seq as number) < 0 ||
      (seq as number) > 2_000_000_000
    ) {
      return answer({}, 400);
    }
    const order = { client, seq: seq as number };
    return answer({ result: await markItem(userId, listId, itemId, mark, order) });
  });
}
