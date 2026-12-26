// Signing out with JavaScript. Not the server action: those run one at a time,
// so it would wait behind items being added on a stalled connection.
import type { NextRequest } from "next/server";

import { endSession } from "@/auth/session";
import { answer } from "@/lib/api";

export async function POST(request: NextRequest) {
  // Another site cannot send this type without being allowed to.
  if (request.headers.get("content-type") !== "application/json") return answer({}, 415);
  try {
    await endSession();
    return answer({});
  } catch (error) {
    console.error("Signing out failed:", error);
    return answer({}, 503);
  }
}
