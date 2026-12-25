"use client";

import { useActionState, useEffect, useRef } from "react";

import rows from "@/app/contacts/page.module.css";
import styles from "@/app/sign-in/sign-in-form.module.css";
import { useMessages } from "@/i18n/client";
import { mayFocus } from "@/lib/focus";
import { sentAction } from "@/sending/actions";
import { caught } from "@/sending/caught";
import type { SentState } from "@/sending/state";

const press = caught<SentState>(sentAction, (_formData, error) => ({ id: Date.now(), error }));

/** What can be done with a received or sent list. */
export function SentButtons({
  side,
  id,
  status,
}: Readonly<{
  side: "inbox" | "sent";
  id: string;
  status: "waiting" | "accepted" | "declined";
}>) {
  const texts = useMessages().sending;
  const [state, action, pending] = useActionState(press, { id: 0 } satisfies SentState);
  const message = useRef<HTMLParagraphElement>(null);
  const buttons = useRef<HTMLDivElement>(null);

  // The button that was used may be gone, so go to what happened.
  useEffect(() => {
    if (state.id && mayFocus(buttons.current)) message.current?.focus();
  }, [state]);

  const button = (intent: string, label: string, className: string) => (
    <form action={action}>
      <input type="hidden" name="intent" value={intent} />
      <input type="hidden" name="id" value={id} />
      <button type="submit" className={className} disabled={pending}>
        {label}
      </button>
    </form>
  );

  /** Asks first, like removing a contact. */
  const remove = (intent: string, question: string) => (
    <details className={rows.confirm}>
      <summary className={`${styles.secondary} ${rows.danger}`}>{texts.remove}</summary>
      <div className={rows.question}>
        <p>{question}</p>
        {button(intent, texts.removeConfirm, `${styles.secondary} ${rows.danger}`)}
      </div>
    </details>
  );

  return (
    <div ref={buttons} className={rows.section}>
      {state.done && (
        <p key={state.id} ref={message} tabIndex={-1} role="status" className={rows.done}>
          {texts.done[state.done]}
        </p>
      )}
      {state.error && (
        <p key={state.id} ref={message} tabIndex={-1} role="alert" className={styles.error}>
          {texts.errors[state.error]}
        </p>
      )}
      <div className={rows.actions}>
        {side === "inbox" ? (
          status === "waiting" ? (
            <>
              {button("accept", texts.accept, styles.primary)}
              {button("decline", texts.decline, styles.secondary)}
            </>
          ) : (
            remove("remove", texts.removeReceivedQuestion)
          )
        ) : status === "waiting" ? (
          button("cancel", texts.cancel, styles.secondary)
        ) : (
          remove("clear", texts.removeSentQuestion)
        )}
      </div>
    </div>
  );
}
