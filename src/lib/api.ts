// What the addresses that open pages call in the background share.
import { NextResponse, type NextRequest } from "next/server";

import { waitingCounts } from "@/alerts/counts";
import { COUNTS_HEADER, writeCounts } from "@/alerts/header";
import { getCurrentUser } from "@/auth/session";
import { isId } from "@/lists/lists";

// Far more than a mark needs.
const MAX_BODY_BYTES = 2048;

export const answer = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

/**
 * Answers for the signed-in user with what `work` returns. When `request` asks
 * for them, the counts for the tabs come along, so that a page that already asks
 * for changes does not ask twice.
 */
export async function signedIn(
  work: (userId: string, user: { id: string; phone: string | null }) => Promise<NextResponse>,
  request?: NextRequest,
) {
  try {
    const user = await getCurrentUser();
    if (!user || user.name === null) return answer({}, 401);
    const response = await work(user.id, user);
    if (request?.headers.has(COUNTS_HEADER)) {
      // Without them the answer is still good.
      try {
        response.headers.set(COUNTS_HEADER, writeCounts(await waitingCounts(user)));
      } catch (error) {
        console.error("Counting for the tabs failed:", error);
      }
    }
    return response;
  } catch (error) {
    console.error("A background request failed:", error);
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

type Mark = {
  listId: string;
  itemId: string;
  mark: "bought" | "unavailable" | null;
  order: { client: string; seq: number };
};

/** Answers a request that marks an item with what `mark` returns. */
export async function markRequest(
  request: NextRequest,
  mark: (userId: string, tap: Mark) => Promise<unknown>,
) {
  // Another site cannot send this type without being allowed to.
  if (request.headers.get("content-type") !== "application/json") return answer({}, 415);
  // The body of someone who is not signed in is never read.
  return signedIn(async (userId) => {
    const text = await readBody(request, MAX_BODY_BYTES);
    if (text === null) return answer({}, 413);
    const body = (parse(text) ?? {}) as Record<string, unknown>;
    const { listId, itemId, client, seq } = body;
    const value = body.mark;
    // Whose tap it was. Someone else may have signed in since.
    if (typeof body.owner === "string" && body.owner !== userId) return answer({}, 401);
    if (
      typeof listId !== "string" ||
      typeof itemId !== "string" ||
      (value !== null && value !== "bought" && value !== "unavailable") ||
      typeof client !== "string" ||
      !isId(client) ||
      !Number.isInteger(seq) ||
      (seq as number) < 0 ||
      (seq as number) > 2_000_000_000
    ) {
      return answer({}, 400);
    }
    const order = { client, seq: seq as number };
    return answer({ result: await mark(userId, { listId, itemId, mark: value, order }) });
  });
}
