"use client";

// Keeps an open page current by asking again every few seconds.
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { COUNTS_HEADER, readCounts } from "@/alerts/header";

import { useBadges } from "./badges";
import { usePendingAdds } from "./pending-adds";
import { usePendingMarks } from "./pending-marks";

const EVERY_MS = 5_000;

/**
 * Asks for `url` now, then every few seconds while the page is visible and
 * online, and at once on return. Failures are left to the next time. When the
 * session has run out it stops and loads the page again, which asks to sign in;
 * not before nothing is unsaved. It asks once more on each return, in case the
 * user has signed in again elsewhere, and goes on if so.
 */
export function usePoll<Answer>(url: string, onAnswer: (answer: Answer) => void) {
  const latest = useRef(onAnswer);
  useEffect(() => {
    latest.current = onAnswer;
  });

  const router = useRouter();
  const unsaved = useUnsaved();
  const { resume, expired } = usePendingMarks();
  const markRefused = useRef(expired);
  useEffect(() => {
    markRefused.current = expired;
  });
  // Since the page was last loaded again for it.
  const pollRefused = useRef(false);
  const badges = useBadges();
  const [signedOut, setSignedOut] = useState(false);
  const reloaded = useRef(false);
  useEffect(() => {
    if (!signedOut || unsaved || reloaded.current) return;
    reloaded.current = true;
    router.refresh();
  }, [signedOut, unsaved, router]);

  useEffect(() => {
    // Not AbortSignal.any or .timeout, which older Safari does not have.
    let request: AbortController | undefined;
    let timer: number | undefined;
    let busy = false;
    let stopped = false;

    const ask = async () => {
      window.clearTimeout(timer);
      // Hidden and offline pages wait for the events below.
      if (stopped || busy || document.visibilityState === "hidden" || !navigator.onLine) return;
      busy = true;
      let refused = false;
      const controller = (request = new AbortController());
      const giveUp = window.setTimeout(() => controller.abort(), EVERY_MS * 2);
      try {
        const since = Date.now();
        const response = await fetch(url, {
          cache: "no-store",
          signal: controller.signal,
          headers: badges.due() ? { [COUNTS_HEADER]: "1" } : undefined,
        });
        const counts = readCounts(response.headers.get(COUNTS_HEADER));
        if (counts) badges.report(counts, since);
        if (response.status === 401) {
          badges.report(null, since);
          refused = true;
          pollRefused.current = true;
          setSignedOut(true);
        }
        if (response.ok) {
          setSignedOut(false);
          reloaded.current = false;
          // Signed in again after a refusal, maybe as someone else: the page
          // has to say who. What is unsaved stays if it is the same user.
          if (pollRefused.current || markRefused.current) {
            pollRefused.current = markRefused.current = false;
            router.refresh();
          }
          resume();
          latest.current(await response.json());
        }
      } catch {
        // Try again later.
      }
      window.clearTimeout(giveUp);
      busy = false;
      // Signed out, only the events below ask again.
      if (!stopped && !refused) timer = window.setTimeout(ask, EVERY_MS);
    };

    ask();
    document.addEventListener("visibilitychange", ask);
    window.addEventListener("online", ask);
    return () => {
      stopped = true;
      request?.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", ask);
      window.removeEventListener("online", ask);
    };
  }, [url, resume, badges, router]);
}

/** Whether anything is not saved yet. */
function useUnsaved() {
  const adds = usePendingAdds();
  const marks = usePendingMarks();
  return marks.unsaved || adds.pending > 0 || adds.failed.length > 0;
}

/**
 * Loads the page's data again, which keeps focus, scroll and what is open or
 * typed. Not while something is unsaved: if the connection drops meanwhile, the
 * browser may load the whole page and lose it.
 */
export function useSafeRefresh() {
  const router = useRouter();
  const unsaved = useUnsaved();
  return () => {
    if (!unsaved) router.refresh();
  };
}

/** Loads the page again when `url` answers another stamp than it was made from. */
export function LiveStamp({ url, stamp }: Readonly<{ url: string; stamp: string }>) {
  const refresh = useSafeRefresh();
  usePoll<{ stamp: string }>(url, (answer) => {
    if (answer.stamp !== stamp) refresh();
  });
  return null;
}

/** For the received and sent views; `stamp` is what the page was made from. */
export function LiveView({ view, stamp }: Readonly<{ view: "inbox" | "sent"; stamp: string }>) {
  return <LiveStamp url={`/api/shopping?view=${view}`} stamp={stamp} />;
}
