// One item of a list that is being shopped, on a received list or a household's.
import type { FormEvent, ReactNode } from "react";

import rows from "@/app/contacts/page.module.css";
import own from "@/app/lists/lists.module.css";
import form from "@/app/sign-in/sign-in-form.module.css";
import { useMessages } from "@/i18n/client";
import type { Messages } from "@/i18n/messages";
import type { Mark } from "@/sending/shopping";

import styles from "./shopping-list.module.css";

type Item = { id: string; name: string; amount: string | null; note: string | null };

type Shown = { item: Item; mark: Mark | null; failed: boolean };

/** What one button of an item sends. */
type Press = {
  action: (formData: FormData) => void;
  onSubmit: (event: FormEvent) => void;
  /** The hidden fields. */
  children: ReactNode;
};

/** The classes of the box around an item. */
export const markClass = (mark: Mark | null, failed: boolean) =>
  `${styles.item} ${mark ? styles[mark] : ""} ${failed ? styles.failed : ""}`;

export const markLabel = (texts: Messages["shopping"], mark: Mark | null, failed: boolean) =>
  failed ? texts.notSaved : mark ? texts[mark] : texts.notMarked;

/** Takes the room of a text without showing it or having it read. */
const Room = ({ text }: Readonly<{ text: string }>) => (
  <span className={styles.room} data-text={text} aria-hidden="true" />
);

const symbols = { bought: "\u2713", unavailable: "\u2715" } as const;

export function MarkContent({
  item,
  mark,
  failed,
  detail,
}: Readonly<Shown & { detail: ReactNode }>) {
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

/** The two buttons of an item, which also work as forms without JavaScript. */
export function MarkButtons({
  item,
  mark,
  failed,
  press,
}: Readonly<Shown & { press: (item: Item, mark: Mark | null) => Press }>) {
  const messages = useMessages();
  const texts = messages.shopping;
  const stateId = `state-${item.id}`;
  const main = press(item, mark === "bought" ? null : "bought");
  // After a failure the second button sends the same choice again.
  const second = press(item, failed ? mark : mark === "unavailable" ? null : "unavailable");

  return (
    <>
      <form action={main.action} onSubmit={main.onSubmit} className={styles.main}>
        {main.children}
        <button
          type="submit"
          className={styles.tick}
          aria-pressed={mark === "bought"}
          aria-describedby={stateId}
        >
          <MarkContent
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
        {markLabel(texts, mark, failed)}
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
    </>
  );
}
