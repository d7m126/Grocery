"use client";

// Shared by the stores that keep unsaved changes above the pages.
import { usePathname } from "next/navigation";
import { useEffect, useState, type Dispatch, type SetStateAction } from "react";

/**
 * Whose changes a store keeps and who was last found to be signed in. `path` is
 * that of the page now shown, once it has been checked for `viewer`. Without that
 * nothing is shown: a page that forgets PageOwner hides the changes rather than
 * showing them to someone else.
 */
export type Owned = { owner?: string; viewer?: string | null; path?: string };

/**
 * The store once `userId` is known to be signed in. Someone else's changes are
 * forgotten; they are kept until then.
 */
export function claimed<Store extends Owned>(
  store: Store,
  userId: string,
  empty: () => Store,
): Store {
  if (store.owner === userId && store.viewer === userId) return store;
  const kept = !store.owner || store.owner === userId ? store : empty();
  return { ...kept, owner: userId, viewer: userId };
}

/** The store while the page at `path`, checked for `userId`, is shown. */
export const confirmed = <Store extends Owned>(
  store: Store,
  userId: string,
  path: string,
  empty: () => Store,
): Store => ({ ...claimed(store, userId, empty), path });

/**
 * Follows what the layout says about who is signed in. Only when that changes:
 * the layout is not rendered again on every navigation, so a page may know
 * better than what it said before.
 */
export function useLayoutUser<Store extends Owned>(
  userId: string | null | undefined,
  setStore: Dispatch<SetStateAction<Store>>,
  empty: () => Store,
) {
  const [seen, setSeen] = useState(userId);
  if (userId !== seen) {
    setSeen(userId);
    if (userId) setStore((now) => claimed(now, userId, empty));
  }
}

/**
 * Whether what is kept may be shown: only to the one it belongs to. The path is
 * compared so that nothing shows before a new page has been checked.
 */
export function useMine({ owner, viewer, path }: Owned) {
  const pathname = usePathname();
  return Boolean(owner) && viewer === owner && path === pathname;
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
