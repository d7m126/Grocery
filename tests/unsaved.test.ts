import { describe, expect, test, vi } from "vitest";

import { claimed, confirmed, useMine as mayShow, type Owned } from "@/components/unsaved";

// Whose unsaved changes are kept, and when they may be shown.

const route = vi.hoisted(() => ({ path: "/" }));
// useMine uses no other hook, so it can be called outside a component.
vi.mock("next/navigation", () => ({ usePathname: () => route.path }));

type Store = Owned & { changes: string[] };
const empty = (): Store => ({ changes: [] });
const shownOn = (store: Store, path: string) => {
  route.path = path;
  return mayShow(store);
};
const kept = (): Store => ({ owner: "a", viewer: "a", changes: ["eggs"] });

describe("confirmed", () => {
  test("nothing is shown before a page has confirmed its user", () => {
    expect(shownOn(kept(), "/inbox")).toBe(false);
    // The layout's word alone is not enough.
    expect(shownOn(claimed(kept(), "a", empty), "/inbox")).toBe(false);
    expect(shownOn(empty(), "/inbox")).toBe(false);
  });

  test("shown only on the path that was confirmed", () => {
    const store = confirmed(kept(), "a", "/inbox", empty);
    expect(shownOn(store, "/inbox")).toBe(true);
    for (const path of ["/", "/inbox/list/1", "/sign-in"]) expect(shownOn(store, path), path).toBe(false);
    // The page is gone.
    expect(shownOn({ ...store, path: undefined }, "/inbox")).toBe(false);
  });

  test("another user drops what was kept, for good", () => {
    const other = confirmed(confirmed(kept(), "a", "/inbox", empty), "b", "/inbox", empty);
    expect(other).toEqual({ owner: "b", viewer: "b", path: "/inbox", changes: [] });
    expect(confirmed(other, "a", "/inbox", empty).changes).toEqual([]);
  });

  test("the same user keeps it, also after being signed out", () => {
    const store = confirmed({ ...kept(), viewer: null }, "a", "/profile", empty);
    expect(store).toEqual({ owner: "a", viewer: "a", path: "/profile", changes: ["eggs"] });
    expect(shownOn(store, "/profile")).toBe(true);
  });
});
