"use client";

// The lists sent to the user, on the Lists page. A waiting one can be answered
// here; what that says stays when its card, or the whole section, is gone.
import Link from "next/link";
import { useActionState, useEffect, useRef, type ReactNode } from "react";

import card from "@/app/profile/page.module.css";
import styles from "@/app/sign-in/sign-in-form.module.css";
import { CheckIcon, ChevronIcon, CrossIcon } from "@/components/icons";
import { useMessages } from "@/i18n/client";
import { mayFocus } from "@/lib/focus";
import { sentAction } from "@/sending/actions";
import { caught } from "@/sending/caught";
import type { SentState } from "@/sending/state";

import own from "./lists.module.css";

const press = caught<SentState>(sentAction, (_formData, error) => ({ id: Date.now(), error }));

export function ReceivedLists({
  lists,
}: Readonly<{
  lists: { id: string; name: string; letter: string; waiting: boolean; detail: ReactNode }[];
}>) {
  const messages = useMessages();
  const texts = messages.sending;
  const [state, action, pending] = useActionState(press, { id: 0 } satisfies SentState);
  const message = useRef<HTMLParagraphElement>(null);
  const area = useRef<HTMLElement>(null);

  useEffect(() => {
    if (state.id && mayFocus(area.current)) message.current?.focus();
  }, [state]);

  if (!lists.length && !state.error) return null;

  const button = (intent: "accept" | "decline", id: string, name: string) => (
    <form action={action}>
      <input type="hidden" name="intent" value={intent} />
      <input type="hidden" name="id" value={id} />
      {/* Accepting here goes to the list itself. */}
      {intent === "accept" && <input type="hidden" name="open" value="1" />}
      <button
        type="submit"
        className={own[intent]}
        aria-label={`${texts[intent]}: ${name}`}
        disabled={pending}
      >
        {intent === "accept" ? <CheckIcon /> : <CrossIcon />}
      </button>
    </form>
  );

  return (
    <section ref={area} className={own.section}>
      <h2>{messages.lists.sentToYou}</h2>
      {state.error && (
        <p key={state.id} ref={message} tabIndex={-1} role="alert" className={styles.error}>
          {texts.errors[state.error]}
        </p>
      )}
      <ul className={own.cards}>
        {lists.map(({ id, name, letter, waiting, detail }) => {
          const circle = (
            <span className={card.circle} aria-hidden="true">
              {letter}
            </span>
          );
          const content = (
            <>
              <span className={card.name}>
                <bdi>{name}</bdi>
              </span>
              <span className={card.detail}>{detail}</span>
            </>
          );
          return (
            <li key={id}>
              {waiting ? (
                <div className={`${card.row} ${card.person} ${own.waiting}`}>
                  {circle}
                  <Link href={`/inbox/list/${id}`} className={`${card.texts} ${own.open}`}>
                    {content}
                  </Link>
                  <div className={own.answers}>
                    {button("accept", id, name)}
                    {button("decline", id, name)}
                  </div>
                </div>
              ) : (
                <Link href={`/inbox/list/${id}`} className={card.row}>
                  {circle}
                  <span className={card.texts}>{content}</span>
                  <span className={card.chevron}>
                    <ChevronIcon />
                  </span>
                </Link>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
