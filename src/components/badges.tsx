"use client";

// The counts on the tabs. The layout brings them with the page; while it is
// visible they are asked for again, by the page's own requests if it makes any.
import { usePathname } from "next/navigation";
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { noCounts, type Counts } from "@/alerts/header";

const EVERY_MS = 20_000;
// From this age on, another request may bring the counts along.
const DUE_MS = 15_000;

function useStore(userId: string | null | undefined, initial: Counts) {
  const [counts, setCounts] = useState(initial);
  const [given, setGiven] = useState(initial);
  if (initial !== given) {
    setGiven(initial);
    setCounts(initial);
  }
  // When they were last asked for, and when the server last rendered them.
  const asked = useRef(0);
  const rendered = useRef(0);
  // Before the effects of the page, which ask at once.
  useLayoutEffect(() => {
    asked.current = rendered.current = Date.now();
  }, [initial]);

  const actions = useMemo(
    () => ({
      /** Whether to ask now. Whoever is told yes has to. */
      due: () => {
        if (Date.now() - asked.current < DUE_MS) return false;
        asked.current = Date.now();
        return true;
      },
      /** What a request made at `since` found. Null: signed out. */
      report: (found: Counts | null, since: number) => {
        if (since >= rendered.current) setCounts(found ?? noCounts);
      },
    }),
    [],
  );

  const pathname = usePathname();
  const active = Boolean(userId) && pathname !== "/sign-in" && pathname !== "/welcome";
  useEffect(() => {
    if (!active) return;
    let request: AbortController | undefined;
    let timer: number | undefined;
    let busy = false;
    let stopped = false;
    let signedOut = false;

    const ask = async () => {
      window.clearTimeout(timer);
      if (stopped || busy || document.visibilityState === "hidden" || !navigator.onLine) return;
      if (actions.due()) {
        busy = true;
        const since = Date.now();
        const controller = (request = new AbortController());
        const giveUp = window.setTimeout(() => controller.abort(), EVERY_MS);
        try {
          const response = await fetch("/api/badges", {
            cache: "no-store",
            signal: controller.signal,
          });
          if (response.status === 401) {
            signedOut = true;
            actions.report(null, since);
          }
          if (response.ok) actions.report(await response.json(), since);
        } catch {
          // Try again later.
        }
        window.clearTimeout(giveUp);
        busy = false;
      }
      // Signed out, only a return asks again.
      if (!stopped && !signedOut) {
        const wait = asked.current + EVERY_MS - Date.now();
        timer = window.setTimeout(ask, Math.max(wait, 1000));
      }
    };
    const back = () => {
      signedOut = false;
      ask();
    };

    timer = window.setTimeout(ask, EVERY_MS);
    document.addEventListener("visibilitychange", back);
    window.addEventListener("online", back);
    return () => {
      stopped = true;
      request?.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("online", back);
    };
  }, [active, actions]);

  return { counts, actions };
}

const Context = createContext<ReturnType<typeof useStore> | null>(null);

export const useBadges = () => useContext(Context)!.actions;
export const useCounts = () => useContext(Context)!.counts;

export function Badges({
  userId,
  initial,
  children,
}: Readonly<{
  userId: string | null | undefined;
  initial: Counts;
  children: React.ReactNode;
}>) {
  return <Context value={useStore(userId, initial)}>{children}</Context>;
}
