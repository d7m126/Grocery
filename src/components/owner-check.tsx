"use client";

import { usePathname, useRouter } from "next/navigation";
import { useLayoutEffect } from "react";

import { usePendingAdds } from "./pending-adds";
import { usePendingMarks } from "./pending-marks";

// The newest page checked so far, by when the server made it.
let newest: { userId: string; at: number } | undefined;
// A limit, should the server's clock be set back.
let reloads = 0;

/** Used through PageOwner, which adds when the server made the page. */
export function OwnerCheck({ userId, at }: Readonly<{ userId: string; at: number }>) {
  const { confirm: confirmAdds, release: releaseAdds } = usePendingAdds();
  const { confirm: confirmMarks, release: releaseMarks } = usePendingMarks();
  const pathname = usePathname();
  const router = useRouter();
  useLayoutEffect(() => {
    const changed = newest !== undefined && newest.userId !== userId;
    // An older page for someone else is one that the router kept, as Back shows
    // it: it must neither claim the changes nor stay. Loading again drops it.
    if (changed && at < newest!.at) {
      if (reloads++ < 3) router.refresh();
      return;
    }
    reloads = 0;
    newest = { userId, at: Math.max(at, newest?.at ?? 0) };
    confirmAdds(userId, pathname);
    confirmMarks(userId, pathname);
    // Someone else has signed in: drops the pages kept for the one before, and
    // loads the layout and its counts again.
    if (changed) router.refresh();
    return () => {
      releaseAdds();
      releaseMarks();
    };
  }, [userId, at, pathname, router, confirmAdds, confirmMarks, releaseAdds, releaseMarks]);
  return null;
}
