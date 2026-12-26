"use client";

import rows from "@/app/contacts/page.module.css";
import form from "@/app/sign-in/sign-in-form.module.css";
import { useMessages } from "@/i18n/client";
import { focusHeading } from "@/lib/focus";

import { SignInButton, usePendingMarks } from "./pending-marks";

/** On the page of a list: its marks that failed, or are still on their way. */
export function UnsavedMarks({ listId, canRetry }: Readonly<{ listId: string; canRetry: boolean }>) {
  const messages = useMessages();
  const texts = messages.shopping;
  const marks = usePendingMarks();
  const mine = Object.values(marks.items).filter((tapped) => tapped.listId === listId);
  const failed = mine.some((tapped) => tapped.state === "failed");
  const sending = mine.some((tapped) => tapped.state === "sending");

  /** The buttons go once they are used. */
  const settle = (act: (listId: string) => void) => () => {
    focusHeading();
    act(listId);
  };

  return (
    <>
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
            {canRetry && (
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
    </>
  );
}
