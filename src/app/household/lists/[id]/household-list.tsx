"use client";

// A list of the household: the list page of one's own lists, with the marking of
// a received one, kept current for everyone.
import Link from "next/link";
import {
  useActionState,
  useEffect,
  useRef,
  useLayoutEffect,
  useState,
  type FormEvent,
} from "react";

import rows from "@/app/contacts/page.module.css";
import own from "@/app/lists/lists.module.css";
import { ListView, type Row } from "@/app/lists/[id]/list-view";
import styles from "@/app/sign-in/sign-in-form.module.css";
import { usePoll, useSafeRefresh } from "@/components/live";
import { MarkButtons, markClass } from "@/components/mark-row";
import { usePendingMarks } from "@/components/pending-marks";
import progressStyles from "@/components/shopping-list.module.css";
import { UnsavedMarks } from "@/components/unsaved-marks";
import { householdListAction } from "@/household/actions";
import type { HouseholdListState } from "@/household/state";
import { useLocale, useMessages } from "@/i18n/client";
import { focusHeading, mayFocus } from "@/lib/focus";
import { formatCount, formatNumber } from "@/lists/format";
import { caught } from "@/sending/caught";
import type { Mark } from "@/sending/shopping";

const press = caught<HouseholdListState>(householdListAction, (_formData, error) => ({
  id: Date.now(),
  error,
}));

type Item = Row & { mark: Mark | null };

type Polled = { version: number; stamp: string; marks: Record<string, Mark> };

export function HouseholdList({
  listId,
  householdId,
  name,
  newKey,
  version,
  stamp,
  items,
}: Readonly<{
  listId: string;
  householdId: string;
  name: string;
  newKey: string;
  version: number;
  stamp: string;
  items: Item[];
}>) {
  const locale = useLocale();
  const messages = useMessages();
  const texts = messages.household;
  const shopping = messages.shopping;
  const marks = usePendingMarks();
  const [state, action, pending] = useActionState(press, { id: 0 } satisfies HouseholdListState);

  // What was asked for in the background, and whether the list can still be seen.
  const [polled, setPolled] = useState<Polled>();
  const [gone, setGone] = useState(false);
  const current =
    polled && polled.version > version
      ? polled.marks
      : Object.fromEntries(items.map((item) => [item.id, item.mark]));
  const currentVersion = Math.max(version, polled?.version ?? 0);

  const refresh = useSafeRefresh();
  usePoll<{ list: Polled | null }>(`/api/household?id=${listId}`, ({ list }) => {
    // Deleted, or no longer in the household: nothing of it stays on screen.
    setGone(!list);
    if (!list) return;
    setPolled(list);
    if (list.stamp !== stamp) refresh();
  });
  useEffect(() => {
    if (gone) focusHeading();
  }, [gone]);

  const { show } = marks;
  // Before painting, so that the notice above does not show and go. Once the
  // list is gone, that notice is what reports the marks not saved.
  useLayoutEffect(() => (gone ? undefined : show(listId)), [gone, listId, show]);

  const shown = new Map(
    items.map((item) => {
      const tapped = marks.items[item.id];
      const saved = current[item.id] ?? null;
      const newer =
        tapped && (tapped.state !== "saved" || currentVersion < (tapped.version ?? 0));
      const failed = tapped?.state === "failed";
      return [item.id, { mark: newer ? tapped.mark : saved, saved, failed }];
    }),
  );
  // A mark that failed is not counted: it may not have been saved.
  const counted = [...shown.values()].map((item) => (item.failed ? item.saved : item.mark));
  const done = counted.filter(Boolean).length;
  const unavailable = counted.filter((mark) => mark === "unavailable").length;
  const bought = items
    .filter((item) => shown.get(item.id)!.mark === "bought" && !shown.get(item.id)!.failed)
    .map((item) => item.id);

  const mine = Object.values(marks.items).filter((tapped) => tapped.listId === listId);
  const unsaved = mine.some((tapped) => tapped.state !== "saved");

  // The items that the open question is about. Others that are bought meanwhile
  // are not removed by answering it.
  const [asked, setAsked] = useState<string[]>();
  const [answered, setAnswered] = useState(state.id);
  if (state.id !== answered) {
    setAnswered(state.id);
    setAsked(undefined);
  }
  const clearing = asked ?? bought;
  const message = useRef<HTMLParagraphElement>(null);
  const area = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state.id && mayFocus(area.current)) message.current?.focus();
  }, [state]);

  const back = (
    <Link href="/household" className={own.back}>
      {texts.title}
    </Link>
  );

  if (gone) {
    return (
      <>
        {back}
        <h1 className={own.title}>
          <bdi>{name}</bdi>
        </h1>
        <p role="alert" className={styles.error}>
          {messages.lists.errors.listGone}
        </p>
      </>
    );
  }

  const head = (row: Row) => {
    const { mark, failed } = shown.get(row.id)!;
    const press = (item: { id: string; name: string }, next: Mark | null) => ({
      action,
      onSubmit: (event: FormEvent) => {
        event.preventDefault();
        marks.mark({
          household: true,
          listId,
          listName: name,
          itemId: item.id,
          itemName: item.name,
          mark: next,
        });
      },
      children: (
        <>
          <input type="hidden" name="intent" value="mark" />
          <input type="hidden" name="listId" value={listId} />
          <input type="hidden" name="itemId" value={item.id} />
          <input type="hidden" name="mark" value={next ?? ""} />
        </>
      ),
    });
    return (
      <div className={markClass(mark, failed)}>
        <MarkButtons item={row} mark={mark} failed={failed} press={press} />
      </div>
    );
  };

  const progress = items.length > 0 && (
    <p className={progressStyles.progress}>
      {shopping.progress
        .replace("#", formatNumber(locale, done))
        .replace("%", formatNumber(locale, items.length))}
      {unavailable > 0 && (
        <>
          {" · "}
          {formatCount(locale, unavailable, shopping.unavailableCount)}
        </>
      )}
    </p>
  );

  const after = (
    <div ref={area} className={rows.section}>
      {state.done && (
        <p key={state.id} ref={message} tabIndex={-1} role="status" className={rows.done}>
          {texts.done[state.done]}
        </p>
      )}
      {state.error && (
        <p key={state.id} ref={message} tabIndex={-1} role="alert" className={styles.error}>
          {messages.lists.errors[state.error]}
        </p>
      )}
      <UnsavedMarks listId={listId} canRetry />
      {(bought.length > 0 || asked) && (
        <div className={rows.actions}>
          {/* A new one for every answer, so that the question closes. */}
          <details
            key={state.id}
            className={rows.confirm}
            onToggle={(event) => setAsked(event.currentTarget.open ? bought : undefined)}
          >
            <summary className={styles.secondary}>{texts.clear}</summary>
            <form action={action} className={rows.question}>
              <input type="hidden" name="intent" value="clear" />
              <input type="hidden" name="listId" value={listId} />
              {clearing.map((id) => (
                <input key={id} type="hidden" name="itemId" value={id} />
              ))}
              <p>{formatCount(locale, clearing.length, texts.clearQuestion)}</p>
              {/* Waits for marks on their way, which the server may not have. */}
              <button type="submit" className={styles.primary} disabled={pending || unsaved}>
                {texts.clearConfirm}
              </button>
            </form>
          </details>
        </div>
      )}
    </div>
  );

  return (
    <>
      {back}
      <h1 className={own.title}>
        <bdi>{name}</bdi>
      </h1>
      {items.length > 0 && (
        <Link href={`/lists/${listId}/send`} className={`${styles.secondary} ${own.send}`}>
          {messages.lists.send}
        </Link>
      )}
      <ListView
        listId={listId}
        name={name}
        newKey={newKey}
        items={items}
        household={{ id: householdId, head, progress, after }}
      />
    </>
  );
}
