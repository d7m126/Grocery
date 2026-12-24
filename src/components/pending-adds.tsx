"use client";

import { unstable_rethrow, usePathname, useRouter } from "next/navigation";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type MouseEvent,
} from "react";

import rows from "@/app/contacts/page.module.css";
import styles from "@/app/sign-in/sign-in-form.module.css";
import { useMessages } from "@/i18n/client";
import { listAction } from "@/lists/actions";
import { emptyItem } from "@/lists/item";
import type { ListState } from "@/lists/state";

import own from "./pending-adds.module.css";

// Items being added are kept here, above the pages, so that one that fails is
// still reported after the user has gone to another page. Only in memory.

/** An item that was not added, kept until it is sent again or dismissed. */
export type Failed = {
  id: number;
  key: string;
  listId: string;
  listName: string;
  data: FormData;
  error: NonNullable<ListState["error"]>;
  /** Put back into the add form of its list, so not listed there. */
  inForm?: boolean;
};

type Store = {
  /** Whose items these are. Undefined: not known yet. */
  owner: string | null | undefined;
  /** The keys of the items that are on their way. */
  pending: string[];
  failed: Failed[];
};

type Answer = { id: number; done?: ListState["done"]; error?: ListState["error"] };

export const sent = (data: FormData, name: string) => String(data.get(name) ?? "");

/** A redirect, such as to sign in, which the router performs by itself. */
const isRedirect = (thrown: unknown) => {
  try {
    unstable_rethrow(thrown);
    return false;
  } catch {
    return true;
  }
};

/**
 * Sends an item to be added. Nothing comes back when the user is redirected.
 * Not in a transition: one that waits for the answer would hold up the router's,
 * and with them going to another page.
 */
async function sendItem(data: FormData): Promise<Answer | undefined> {
  try {
    return await listAction({ id: 0, values: emptyItem, key: "" }, data);
  } catch (thrown) {
    return isRedirect(thrown) ? undefined : { id: Date.now(), error: "unavailable" };
  }
}

function useStore(userId: string | null | undefined) {
  const router = useRouter();
  const pathname = usePathname();
  const [store, setStore] = useState<Store>({ owner: userId, pending: [], failed: [] });
  // The list whose page is shown: it lists its own failed items.
  const [shown, setShown] = useState<string>();

  // Everything is forgotten on signing out, and when someone else is signed in.
  // The layout is not rendered again on every navigation, so a session that ran
  // out shows only by the page. Undefined: who is signed in could not be checked.
  const owner =
    pathname === "/sign-in" || pathname === "/welcome"
      ? null
      : userId === undefined
        ? store.owner
        : userId;
  if (owner !== store.owner) {
    // Learning who it is, after a check that failed, is not a change of user.
    const same = store.owner === undefined && owner;
    setStore(same ? { ...store, owner } : { owner, pending: [], failed: [] });
  }

  const actions = useMemo(() => {
    const change = (update: (failed: Failed[]) => Failed[]) =>
      setStore((now) => ({ ...now, failed: update(now.failed) }));
    return {
      dismiss: (key: string) => change((failed) => failed.filter((item) => item.key !== key)),
      hold: (key: string) =>
        change((failed) =>
          failed.map((item) => (item.key === key ? { ...item, inForm: true } : item)),
        ),
      /** The form that an item was put back into has been emptied. */
      forgetHeld: (listId: string) =>
        change((failed) => failed.filter((item) => item.listId !== listId || !item.inForm)),
      show: (listId: string) => setShown(listId),
      /** What was in the form goes with the page, so it is listed again. */
      leave: (listId: string) => {
        setShown(undefined);
        change((failed) =>
          failed.map((item) => (item.listId === listId ? { ...item, inForm: false } : item)),
        );
      },
      rename: (listId: string, listName: string) =>
        change((failed) =>
          failed.map((item) => (item.listId === listId ? { ...item, listName } : item)),
        ),
    };
  }, []);

  const send = async (listName: string, data: FormData) => {
    const key = sent(data, "key");
    const listId = sent(data, "listId");
    // The server refuses the item if someone else has signed in meanwhile.
    if (owner) data.set("owner", owner);
    setStore((now) => ({
      ...now,
      pending: [...now.pending, key],
      failed: now.failed.filter((item) => item.key !== key),
    }));
    const answer = await sendItem(data);
    setStore((now) => {
      // Forgotten meanwhile.
      if (!now.pending.includes(key)) return now;
      // Not signed in as before.
      if (!answer) return { ...now, pending: [], failed: [] };
      const { id, error } = answer;
      return {
        ...now,
        pending: now.pending.filter((other) => other !== key),
        failed: error
          ? [...now.failed, { id, key, listId, listName, data, error }]
          : now.failed,
      };
    });
    // The router drops the redirect if the user went to another page meanwhile.
    if (!answer) router.refresh();
    return answer;
  };

  return { ...actions, send, shown, failed: store.failed, pending: store.pending.length };
}

const Context = createContext<ReturnType<typeof useStore> | null>(null);

export const usePendingAdds = () => useContext(Context)!;

export function PendingAdds({
  userId,
  children,
}: Readonly<{ userId: string | null | undefined; children: React.ReactNode }>) {
  const store = useStore(userId);

  // Reloading or closing would lose what is not saved.
  const unsaved = store.pending > 0 || store.failed.length > 0;
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  return <Context value={store}>{children}</Context>;
}

/** Moves the focus off an entry that is about to go away. */
const leaveEntry = (button: HTMLElement) => {
  const entry = button.closest("li")!;
  const other = entry.nextElementSibling ?? entry.previousElementSibling;
  let target = other?.querySelector<HTMLElement>("button");
  if (!target) {
    target = document.querySelector<HTMLElement>("main h1");
    target?.setAttribute("tabindex", "-1");
  }
  target?.focus({ preventScroll: true });
};

/** The items that were not added, on every page but that of their list. */
export function FailedAdds() {
  const texts = useMessages().lists;
  const { failed, shown, send, dismiss } = usePendingAdds();
  const elsewhere = failed.filter((item) => item.listId !== shown);
  if (elsewhere.length === 0) return null;

  // A second tap would hit the item that moved up.
  const once = (act: () => void) => (event: MouseEvent<HTMLButtonElement>) => {
    if (event.detail > 1) return;
    leaveEntry(event.currentTarget);
    act();
  };

  return (
    <section className={own.notice} aria-label={texts.notSavedTitle}>
      <ul className={rows.list}>
        {elsewhere.map((item) => {
          const id = `notice-${item.key}`;
          return (
            <li key={item.key} className={`${rows.row} ${own.entry}`}>
              <div id={id} role="alert">
                <p className={`${rows.name} ${own.clamp}`}>
                  <bdi>{sent(item.data, "name")}</bdi>
                </p>
                <p className={own.clamp}>
                  {texts.notSaved} <bdi>{item.listName}</bdi>
                </p>
                <p className={styles.error}>{texts.errors[item.error]}</p>
              </div>
              <div className={rows.actions}>
                <button
                  type="button"
                  className={styles.secondary}
                  aria-describedby={id}
                  onClick={once(() => send(item.listName, item.data))}
                >
                  {texts.retry}
                </button>
                <button
                  type="button"
                  className={styles.secondary}
                  aria-describedby={id}
                  onClick={once(() => dismiss(item.key))}
                >
                  {texts.dismiss}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
