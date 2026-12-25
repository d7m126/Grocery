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
import { focusHeading, mayFocus } from "@/lib/focus";
import { formatCount, formatNumber } from "@/lists/format";
import { shopAction } from "@/sending/actions";
import { caught } from "@/sending/caught";
import type { Mark, Shopping } from "@/sending/shopping";
import type { ShopState } from "@/sending/state";

import { usePoll, useSafeRefresh } from "./live";
import { SignInButton, usePendingMarks } from "./pending-marks";
import styles from "./shopping-list.module.css";

const shop = caught<ShopState>(shopAction, (_formData, error) => ({ id: Date.now(), error }));

type Item = {
  id: string;
  name: string;
  amount: string | null;
  note: string | null;
  mark: Mark | null;
};

type Shown = { item: Item; mark: Mark | null; failed: boolean };

/** Takes the room of a text without showing it or having it read. */
const Room = ({ text }: Readonly<{ text: string }>) => (
  <span className={styles.room} data-text={text} aria-hidden="true" />
);

const symbols = { bought: "\u2713", unavailable: "\u2715" } as const;

function Content({ item, mark, failed, detail }: Readonly<Shown & { detail: React.ReactNode }>) {
  return (
    <>
      <span className={styles.box} aria-hidden="true">
        {failed ? "!" : mark && symbols[mark]}
      </span>
      <span className={styles.text}>
        <span className={`${rows.name} ${styles.name}`}>
          <bdi>{item.name}</bdi>
        </span>
        {detail}
        {item.note && (
          <span className={`${form.hint} ${own.wrap}`} dir="auto">
            {item.note}
          </span>
        )}
      </span>
    </>
  );
}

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
    // Gone, or answered: the buttons and the page come from the server.
    if (!list || list.status !== status) refresh();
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

  const tap = (item: Item, mark: Mark | null) => (event: FormEvent) => {
    event.preventDefault();
    marks.mark({ listId: id, listName: name, itemId: item.id, itemName: item.name, mark });
  };

  /** For the buttons under the list, which go once they are used. */
  const settle = (act: (listId: string) => void) => () => {
    focusHeading();
    act(id);
  };

  /** One button of an item, which also works as a form without JavaScript. */
  const press = (item: Item, mark: Mark | null) => ({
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

    const label = failed ? texts.notSaved : mark ? texts[mark] : texts.notMarked;
    const className = `${styles.item} ${mark ? styles[mark] : ""} ${failed ? styles.failed : ""}`;

    if (!shopping) {
      return (
        <li key={item.id} className={`${className} ${styles.readOnly}`}>
          <Content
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

    const stateId = `state-${item.id}`;
    const main = press(item, mark === "bought" ? null : "bought");
    // After a failure the second button sends the same choice again.
    const second = press(
      item,
      failed ? mark : mark === "unavailable" ? null : "unavailable",
    );
    return (
      <li key={item.id} className={className}>
        <form action={main.action} onSubmit={main.onSubmit} className={styles.main}>
          {main.children}
          <button
            type="submit"
            className={styles.tick}
            aria-pressed={mark === "bought"}
            aria-describedby={stateId}
          >
            <Content
              item={item}
              mark={mark}
              failed={failed}
              // Has the room for "Not saved" all along, so that nothing moves.
              detail={
                <span className={styles.stack}>
                  <Room text={`${texts.notSaved} ${item.amount ?? "\u00a0"}`} />
                  <span>
                    {failed && <span className={form.error}>{texts.notSaved} </span>}
                    {item.amount ?? "\u00a0"}
                  </span>
                </span>
              }
            />
          </button>
        </form>
        <span id={stateId} className={styles.hidden}>
          {label}
        </span>
        {failed && (
          <span role="alert" className={styles.hidden}>
            {texts.notSaved}: <bdi>{item.name}</bdi>
          </span>
        )}
        <form action={second.action} onSubmit={second.onSubmit} className={styles.side}>
          {second.children}
          <button
            type="submit"
            aria-pressed={failed ? undefined : mark === "unavailable"}
            aria-label={`${failed ? messages.lists.retry : texts.unavailable}: ${item.name}`}
          >
            <span className={styles.stack}>
              <Room text={texts.unavailable} />
              <Room text={messages.lists.retry} />
              <span>{failed ? messages.lists.retry : texts.unavailable}</span>
            </span>
          </button>
        </form>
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
          {failed && (
            <>
              {marks.expired ? (
                <p role="alert" className={form.error}>
                  {texts.signedOut}
                </p>
              ) : (
                <p className={form.error}>{texts.failed}</p>
              )}
              <div className={rows.actions}>
                {marks.expired && <SignInButton className={form.secondary} />}
                {shopping && (
                  <button type="button" className={form.secondary} onClick={settle(marks.retry)}>
                    {messages.lists.retry}
                  </button>
                )}
                <button type="button" className={form.secondary} onClick={settle(marks.discard)}>
                  {texts.discard}
                </button>
              </div>
            </>
          )}
          {sending && !failed && <p className={form.hint}>{texts.saving}</p>}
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
