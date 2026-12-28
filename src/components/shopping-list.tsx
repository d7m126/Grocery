"use client";

// A received or sent list: its state, items and marks, and for the recipient of
// an accepted one, the shopping. It only needs items with marks and a version,
// so lists shared with a household can use the same.
import {
  useActionState,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";

import rows from "@/app/contacts/page.module.css";
import own from "@/app/lists/lists.module.css";
import form from "@/app/sign-in/sign-in-form.module.css";
import { useLocale, useMessages } from "@/i18n/client";
import { mayFocus } from "@/lib/focus";
import { formatCount, formatNumber } from "@/lists/format";
import { shopAction } from "@/sending/actions";
import { caught } from "@/sending/caught";
import type { Mark, Shopping } from "@/sending/shopping";
import type { ShopState } from "@/sending/state";

import { usePoll, useSafeRefresh } from "./live";
import { MarkButtons, markClass, MarkContent, markLabel } from "./mark-row";
import { usePendingMarks } from "./pending-marks";
import styles from "./shopping-list.module.css";
import { UnsavedMarks } from "./unsaved-marks";

const shop = caught<ShopState>(shopAction, (_formData, error) => ({ id: Date.now(), error }));

type Item = {
  id: string;
  name: string;
  amount: string | null;
  note: string | null;
  mark: Mark | null;
};

type Shown = { item: Item; mark: Mark | null; failed: boolean };

export function ShoppingList({
  side,
  id,
  name,
  date,
  status,
  finished,
  version,
  items,
  children,
}: Readonly<{
  side: "inbox" | "sent";
  id: string;
  name: string;
  /** Already formatted. */
  date: string;
  status: Shopping["status"];
  finished: boolean;
  version: number;
  items: Item[];
  /** Shown between the state of the list and its items. */
  children: React.ReactNode;
}>) {
  const locale = useLocale();
  const messages = useMessages();
  const texts = messages.shopping;
  const marks = usePendingMarks();
  const [state, action, pending] = useActionState(shop, { id: 0 } satisfies ShopState);

  // What was asked for in the background, while it is newer than the page.
  const [polled, setPolled] = useState<Shopping>();
  const current =
    polled && polled.version > version
      ? polled
      : {
          status,
          finished,
          version,
          marks: Object.fromEntries(items.map((item) => [item.id, item.mark])),
        };

  // Marks refused because the list was finished: old news once it is open again.
  const late =
    side === "inbox"
      ? marks.refused.filter((entry) => entry.listId === id && entry.reason === "finished")
      : [];
  const reopened = late.filter(
    (entry) => !current.finished && current.version > entry.version!,
  );
  // Before painting, so that the message does not show and go.
  useLayoutEffect(() => {
    if (reopened.length) marks.dismiss(reopened);
  });
  const { show } = marks;
  // Before painting, so that the notice above does not show and go.
  useLayoutEffect(() => (side === "inbox" ? show(id) : undefined), [side, id, show]);

  const refresh = useSafeRefresh();
  usePoll<{ list: Shopping | null }>(`/api/shopping?view=${side}&id=${id}`, ({ list }) => {
    if (list) setPolled(list);
    // Gone, answered, finished or reopened: the buttons, the header and the rest
    // of the page come from the server.
    if (!list || list.status !== status || list.finished !== finished) refresh();
  });

  const shown = items.map((item): Shown => {
    const tapped = side === "inbox" ? marks.items[item.id] : undefined;
    const saved = current.marks[item.id] ?? null;
    const newer =
      tapped && (tapped.state !== "saved" || current.version < (tapped.version ?? 0));
    return { item, mark: newer ? tapped.mark : saved, failed: tapped?.state === "failed" };
  });
  // A mark that failed is not counted: it may not have been saved.
  const counted = shown.map(({ item, mark, failed }) =>
    failed ? (current.marks[item.id] ?? null) : mark,
  );
  const done = counted.filter(Boolean).length;
  const unavailable = counted.filter((mark) => mark === "unavailable").length;
  const unmarked = items.length - done;

  const mine = Object.values(marks.items).filter((tapped) => tapped.listId === id);
  const failed = mine.some((tapped) => tapped.state === "failed");
  const sending = mine.some((tapped) => tapped.state === "sending");
  const shopping = side === "inbox" && current.status === "accepted" && !current.finished;

  const message = useRef<HTMLParagraphElement>(null);
  const area = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state.id && mayFocus(area.current)) message.current?.focus();
  }, [state]);

  const tap = (item: Pick<Item, "id" | "name">, mark: Mark | null) => (event: FormEvent) => {
    event.preventDefault();
    marks.mark({ listId: id, listName: name, itemId: item.id, itemName: item.name, mark });
  };

  /** One button of an item, which also works as a form without JavaScript. */
  const press = (item: Pick<Item, "id" | "name">, mark: Mark | null) => ({
    action,
    onSubmit: tap(item, mark),
    children: (
      <>
        <input type="hidden" name="intent" value="mark" />
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="itemId" value={item.id} />
        <input type="hidden" name="mark" value={mark ?? ""} />
      </>
    ),
  });

  const row = ({ item, mark, failed }: Shown) => {
    if (current.status !== "accepted") {
      return (
        <li key={item.id} className={rows.row}>
          <p className={rows.name}>
            <bdi>{item.name}</bdi>
          </p>
          {item.amount && <p>{item.amount}</p>}
          {item.note && (
            <p className={`${form.hint} ${own.wrap}`} dir="auto">
              {item.note}
            </p>
          )}
        </li>
      );
    }

    const className = markClass(mark, failed);

    if (!shopping) {
      const label = markLabel(texts, mark, failed);
      return (
        <li key={item.id} className={`${className} ${styles.readOnly}`}>
          <MarkContent
            item={item}
            mark={mark}
            failed={failed}
            detail={
              <>
                {item.amount && <span>{item.amount}</span>}
                <span className={mark ? styles.state : styles.hidden}>{label}</span>
              </>
            }
          />
        </li>
      );
    }

    return (
      <li key={item.id} className={className}>
        <MarkButtons item={item} mark={mark} failed={failed} press={press} />
      </li>
    );
  };

  const finish = (
    <form action={action}>
      <input type="hidden" name="intent" value="finish" />
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="unmarked" value={unmarked} />
      <button type="submit" className={form.primary} disabled={pending || sending || failed}>
        {unmarked ? texts.finishConfirm : texts.finish}
      </button>
    </form>
  );

  return (
    <>
      <p className={form.hint}>
        <bdi>{date}</bdi>
        {" · "}
        {current.finished ? texts.finished : messages.sending.status[current.status]}
      </p>
      {children}
      <section className={rows.section}>
        <h2>{messages.lists.items}</h2>
        {current.status === "accepted" && (
          <p className={styles.progress}>
            {texts.progress
              .replace("#", formatNumber(locale, done))
              .replace("%", formatNumber(locale, items.length))}
            {unavailable > 0 && (
              <>
                {" · "}
                {formatCount(locale, unavailable, texts.unavailableCount)}
              </>
            )}
          </p>
        )}
        {late.length > 0 && (
          <p role="alert" className={form.error}>
            {texts.errors.refused}
          </p>
        )}
        <ul className={rows.list}>{shown.map(row)}</ul>
      </section>
      {side === "inbox" && current.status === "accepted" && (
        <div ref={area} className={rows.section}>
          {state.done && (state.done === "finished") === current.finished && (
            <p key={state.id} ref={message} tabIndex={-1} role="status" className={rows.done}>
              {texts.done[state.done]}
            </p>
          )}
          {state.error && (
            <p key={state.id} ref={message} tabIndex={-1} role="alert" className={form.error}>
              {texts.errors[state.error]}
            </p>
          )}
          <UnsavedMarks listId={id} canRetry={shopping} />
          {current.finished ? (
            <form action={action}>
              <input type="hidden" name="intent" value="reopen" />
              <input type="hidden" name="id" value={id} />
              <button type="submit" className={form.secondary} disabled={pending}>
                {texts.reopen}
              </button>
            </form>
          ) : unmarked ? (
            <div className={rows.actions}>
              <details className={rows.confirm}>
                <summary className={form.secondary}>{texts.finish}</summary>
                <div className={rows.question}>
                  <p>{formatCount(locale, unmarked, texts.finishQuestion)}</p>
                  {finish}
                </div>
              </details>
            </div>
          ) : (
            finish
          )}
        </div>
      )}
    </>
  );
}
