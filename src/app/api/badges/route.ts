// The counts for the tabs, on pages that do not ask for anything else.
import { waitingCounts } from "@/alerts/counts";
import { answer, signedIn } from "@/lib/api";

export function GET() {
  return signedIn(async (_userId, user) => answer(await waitingCounts(user)));
}
