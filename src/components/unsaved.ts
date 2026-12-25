"use client";

// Shared by the stores that keep unsaved changes above the pages.
import { usePathname } from "next/navigation";
import { useEffect } from "react";

/**
 * Whose changes a store should be keeping, when it keeps those of `stored`.
 * Everything is forgotten on signing out, and when someone else is signed in.
 * The layout is not rendered again on every navigation, so a session that ran
 * out shows only by the page. Undefined: who is signed in could not be checked.
 */
export function useOwner(
  userId: string | null | undefined,
  stored: string | null | undefined,
) {
  const pathname = usePathname();
  if (pathname === "/sign-in" || pathname === "/welcome") return null;
  return userId === undefined ? stored : userId;
}

/** Reloading or closing would lose what is not saved. */
export function useLeaveWarning(unsaved: boolean) {
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);
}
