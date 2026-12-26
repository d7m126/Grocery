"use client";

// Marks being saved are kept here, above the pages, so that a tap shows at once,
// going to another page, or having to sign in again, loses nothing and a mark
// that fails or is refused is still reported. Only in memory.
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useRef,
  useState,
  type MouseEvent,
} from "react";

import rows from "@/app/contacts/page.module.css";
import styles from "@/app/sign-in/sign-in-form.module.css";
import { signInPath } from "@/auth/return-path";
import { useMessages } from "@/i18n/client";
import { focusHeading } from "@/lib/focus";
import { asUuid } from "@/lists/item";
import type { Mark, MarkResult } from "@/sending/shopping";

import own from "./pending-adds.module.css";
import { confirmed, useLayoutUser, useLeaveWarning, useMine, type Owned } from "./unsaved";

/** The page of a list with marks. */
const listPath = ({ household, listId }: Pick<Tapped, "household" | "listId">) =>
  household ? `/household/lists/${listId}` : `/inbox/list/${listId}`;

// A request with no answer by then counts as failed.
const GIVE_UP_MS = 15_000;

/** The latest tap on one item. */
export type Tapped = {
  /** The list is a household's, not a received one. */
  household?: boolean;
  listId: string;
  listName: string;
  itemId: string;
  itemName: string;
  mark: Mark | null;
  seq: number;
  state: "sending" | "failed" | "saved";
  /** Of the list, once saved: pages at least this new show it. */
  version?: number;
};

/** A mark the server would not take. It cannot be sent again. */
export type Refused = Pick<
  Tapped,
  "household" | "listId" | "listName" | "itemId" | "itemName"
> & {
  reason: "finished" | "gone" | "itemGone";
  /** Of the list, if finished: a page newer than this shows it open again. */
  version?: number;
};

type Store = Owned & {
  items: Record<string, Tapped>;
  refused: Refused[];
  /** A mark was not taken because the session had run out. */
  expired: boolean;
};

const empty = (): Store => ({
  items: {},
  refused: [],
  expired: false,
});

// Not crypto.randomUUID, which only exists on HTTPS and localhost.
const randomId = () =>
  asUuid(
    Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join(""),
  );

function useStore(userId: string | null | undefined) {
  const [store, setStore] = useState<Store>(() => ({
    ...empty(),
    owner: userId ?? undefined,
    viewer: userId,
  }));
  // Together they tell the server which of two taps on an item is the later one.
  const client = useRef<string>(undefined);
  const seq = useRef(0);
  // The list whose page is shown: it says itself that the list was finished.
  const [shown, setShown] = useState<string>();
  const show = useCallback((listId: string) => {
    setShown(listId);
    return () => setShown(undefined);
  }, []);

  /** For when the server has answered a signed-in request again. */
  const resume = useCallback(
    () => setStore((now) => (now.expired ? { ...now, expired: false } : now)),
    [],
  );

  useLayoutUser(userId, setStore, empty);
  const mine = useMine(store);
  const { owner } = store;
  // Signing in again is on its way: the next request says whether it worked.
  if (usePathname() === "/sign-in" && store.expired) resume();
  const confirm = useCallback(
    (userId: string, path: string) => setStore((now) => confirmed(now, userId, path, empty)),
    [],
  );
  const release = useCallback(() => setStore((now) => ({ ...now, path: undefined })), []);

  /** Changes the item, unless it was tapped again or forgotten meanwhile. */
  const settle = (itemId: string, number: number, change: Partial<Tapped> | null) =>
    setStore((now) => {
      const item = now.items[itemId];
      if (item?.seq !== number) return now;
      const items = { ...now.items };
      if (change) items[itemId] = { ...item, ...change };
      else delete items[itemId];
      return { ...now, items };
    });

  // Every tap is sent at once. Answers may come in any order: only the one to
  // the latest tap counts, and the server ignores an older tap that comes late.
  const mark = async (
    tap: Pick<Tapped, "household" | "listId" | "listName" | "itemId" | "itemName" | "mark">,
  ) => {
    const { household, listId, listName, itemId, itemName, mark } = tap;
    const number = ++seq.current;
    client.current ??= randomId();
    setStore((now) => ({
      ...now,
      items: { ...now.items, [itemId]: { ...tap, seq: number, state: "sending" } },
      refused: now.refused.filter((entry) => entry.itemId !== itemId),
    }));

    let result: MarkResult | "itemGone" | undefined;
    // Not AbortSignal.timeout, which older Safari does not have.
    const controller = new AbortController();
    const giveUp = window.setTimeout(() => controller.abort(), GIVE_UP_MS);
    try {
      const response = await fetch(household ? "/api/household" : "/api/shopping", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          listId,
          itemId,
          mark,
          client: client.current,
          seq: number,
          owner,
        }),
        signal: controller.signal,
      });
      // Not loading the page again: that would sign it out and drop the marks.
      // Unless tapped again since: that tap's own answer says.
      if (response.status === 401) {
        setStore((now) =>
          now.items[itemId]?.seq === number ? { ...now, expired: true } : now,
        );
      }
      if (response.ok) {
        ({ result } = await response.json());
        resume();
      }
    } catch {
      // Offline, or the answer was lost.
    }
    window.clearTimeout(giveUp);

    if (!result) return settle(itemId, number, { state: "failed" });
    if (typeof result === "object" && "version" in result) {
      return settle(itemId, number, { state: "saved", version: result.version });
    }
    const refusal: Refused = {
      household,
      listId,
      listName,
      itemId,
      itemName,
      ...(typeof result === "string"
        ? { reason: result }
        : { reason: "finished", version: result.finishedVersion }),
    };
    setStore((now) => {
      // Tapped again or forgotten meanwhile.
      if (now.items[itemId]?.seq !== number) return now;
      const items = { ...now.items };
      delete items[itemId];
      return { ...now, items, refused: [...now.refused, refusal] };
    });
  };

  // Only the viewer's own.
  const items = mine ? store.items : {};
  const all = Object.values(items);
  const failed = all.filter((item) => item.state === "failed");
  const failedOn = (listId: string) => failed.filter((item) => item.listId === listId);

  return {
    items,
    refused: mine ? store.refused : [],
    shown,
    show,
    expired: store.expired,
    resume,
    confirm,
    release,
    /** For signing out. */
    forget: () => setStore(empty()),
    dismiss: (entries: Refused[]) =>
      setStore((now) => ({
        ...now,
        refused: now.refused.filter((entry) => !entries.includes(entry)),
      })),
    failed,
    unsaved: all.some((item) => item.state !== "saved"),
    /** Whether anything is kept unsaved, whoever's it is. */
    waiting: Object.values(store.items).some((item) => item.state !== "saved"),
    mark,
    retry: (listId: string) => failedOn(listId).forEach((item) => void mark(item)),
    /** Gives up on what failed: the list shows what the server has. */
    discard: (listId: string) =>
      setStore((now) => ({
        ...now,
        items: Object.fromEntries(
          Object.entries(now.items).filter(
            ([, item]) => item.listId !== listId || item.state !== "failed",
          ),
        ),
      })),
  };
}

const Context = createContext<ReturnType<typeof useStore> | null>(null);

export const usePendingMarks = () => useContext(Context)!;

export function PendingMarks({
  userId,
  children,
}: Readonly<{ userId: string | null | undefined; children: React.ReactNode }>) {
  const store = useStore(userId);
  useLeaveWarning(store.waiting);
  return <Context value={store}>{children}</Context>;
}

/** To the sign-in page and back here. The marks not saved are kept. */
export function SignInButton({ className }: Readonly<{ className: string }>) {
  const { signIn } = useMessages();
  const router = useRouter();
  const pathname = usePathname();
  return (
    <button type="button" className={className} onClick={() => router.push(signInPath(pathname))}>
      {signIn.title}
    </button>
  );
}

/**
 * The lists with marks that failed, on every page but their own, and the marks
 * that were refused, wherever the page does not say so itself.
 */
export function FailedMarks() {
  const texts = useMessages();
  const { failed, retry, discard, refused, shown, dismiss, expired } = usePendingMarks();
  const lists = new Map(
    failed.filter((item) => item.listId !== shown).map((item) => [item.listId, item]),
  );
  const unsaid = refused.filter(
    (entry) => entry.reason !== "finished" || entry.listId !== shown,
  );
  if (lists.size === 0 && unsaid.length === 0) return null;

  // The entry may go, and a second tap would hit the one that moved up.
  const once = (act: () => void) => (event: MouseEvent<HTMLButtonElement>) => {
    if (event.detail > 1) return;
    focusHeading();
    act();
  };

  return (
    <section className={own.notice} aria-label={texts.shopping.listNotSaved}>
      <ul className={rows.list}>
        {expired && lists.size > 0 && (
          <li className={`${rows.row} ${own.entry}`}>
            <p role="alert" className={styles.error}>
              {texts.shopping.signedOut}
            </p>
            <div className={rows.actions}>
              <SignInButton className={styles.secondary} />
            </div>
          </li>
        )}
        {[...lists].map(([listId, item]) => (
          <li key={listId} className={`${rows.row} ${own.entry}`}>
            <p id={`marks-${listId}`} role="alert" className={own.clamp}>
              <span className={styles.error}>{texts.shopping.listNotSaved}</span>{" "}
              <Link href={listPath(item)} className={own.link}>
                <bdi>{item.listName}</bdi>
              </Link>
            </p>
            <div className={rows.actions}>
              <button
                type="button"
                className={styles.secondary}
                aria-describedby={`marks-${listId}`}
                onClick={once(() => retry(listId))}
              >
                {texts.lists.retry}
              </button>
              <button
                type="button"
                className={styles.secondary}
                aria-describedby={`marks-${listId}`}
                onClick={once(() => discard(listId))}
              >
                {texts.shopping.discard}
              </button>
            </div>
          </li>
        ))}
        {unsaid.map((entry) => {
          const id = `refused-${entry.itemId}`;
          const name = <bdi>{entry.listName}</bdi>;
          return (
            <li key={entry.itemId} className={`${rows.row} ${own.entry}`}>
              <div id={id} role="alert">
                <p className={`${rows.name} ${own.clamp}`}>
                  <bdi>{entry.itemName}</bdi>
                </p>
                <p className={own.clamp}>
                  {texts.shopping.listNotSaved}{" "}
                  {entry.reason === "gone" ? (
                    name
                  ) : (
                    <Link href={listPath(entry)} className={own.link}>
                      {name}
                    </Link>
                  )}
                </p>
                <p className={styles.error}>{texts.shopping.refusedBecause[entry.reason]}</p>
              </div>
              <div className={rows.actions}>
                <button
                  type="button"
                  className={styles.secondary}
                  aria-describedby={id}
                  onClick={once(() => dismiss([entry]))}
                >
                  {texts.lists.dismiss}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
