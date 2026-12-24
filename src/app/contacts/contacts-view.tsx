"use client";

import { useActionState, useEffect, useRef, useState } from "react";

import styles from "@/app/sign-in/sign-in-form.module.css";
import type { CountryOption } from "@/auth/countries";
import { contactsAction } from "@/contacts/actions";
import type { ContactsState } from "@/contacts/state";
import { useMessages } from "@/i18n/client";

import own from "./page.module.css";

type Row = { id: string; name?: string; phone: string };

export function ContactsView({
  countries,
  defaultCountry,
  incoming,
  outgoing,
  contacts,
  blocked,
}: Readonly<{
  countries: CountryOption[];
  defaultCountry: string;
  incoming: Row[];
  outgoing: Row[];
  contacts: Row[];
  blocked: Row[];
}>) {
  const messages = useMessages();
  const texts = messages.contacts;
  const [state, action, pending] = useActionState(contactsAction, {
    id: 0,
    country: defaultCountry,
    phone: "",
  } satisfies ContactsState);
  // The add form follows only its own answers, so that using a row leaves what
  // is being typed there.
  const [added, setAdded] = useState<ContactsState>({
    id: 0,
    country: defaultCountry,
    phone: "",
  });
  if (state.adding && state.id !== added.id) setAdded(state);
  const input = useRef<HTMLInputElement>(null);
  const message = useRef<HTMLParagraphElement>(null);

  const addError = state.adding ? state.error : undefined;
  const otherError = state.adding ? undefined : state.error;

  // The row that was used may be gone, so go to what happened, or to the field
  // to correct.
  useEffect(() => {
    if (!state.id) return;
    (state.adding && state.error ? input.current : message.current)?.focus();
  }, [state]);

  /** A button that does one thing to one row. */
  const button = (intent: string, id: string, label: string, className: string) => (
    <form action={action}>
      <input type="hidden" name="intent" value={intent} />
      <input type="hidden" name="id" value={id} />
      <button type="submit" className={className} disabled={pending} aria-describedby={`row-${id}`}>
        {label}
      </button>
    </form>
  );

  /** Asks first. <details> works with a keyboard and without JavaScript. */
  const confirm = (
    intent: string,
    id: string,
    label: string,
    question: string,
    yes: string,
  ) => (
    <details className={own.confirm}>
      <summary className={styles.secondary} aria-describedby={`row-${id}`}>
        {label}
      </summary>
      <div className={own.question}>
        <p>{question}</p>
        {button(intent, id, yes, `${styles.secondary} ${own.danger}`)}
      </div>
    </details>
  );

  const section = (
    title: string,
    empty: string,
    rows: Row[],
    actions: (id: string) => React.ReactNode,
    note?: string,
  ) => (
    <section className={own.section}>
      <h2>{title}</h2>
      {rows.length === 0 ? (
        <p className={styles.hint}>{empty}</p>
      ) : (
        <ul className={own.list}>
          {rows.map(({ id, name, phone }) => (
            <li key={id} className={own.row}>
              <div id={`row-${id}`}>
                {name !== undefined && (
                  <p className={own.name}>
                    <bdi>{name}</bdi>
                  </p>
                )}
                <p className={name === undefined ? own.name : styles.hint}>
                  <bdi dir="ltr">{phone}</bdi>
                </p>
              </div>
              {note && <p className={styles.hint}>{note}</p>}
              <div className={own.actions}>{actions(id)}</div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );

  return (
    <>
      {state.done && (
        <p key={state.id} ref={message} tabIndex={-1} role="status" className={own.done}>
          {texts.done[state.done]}
        </p>
      )}
      {otherError && (
        <p key={state.id} ref={message} tabIndex={-1} role="alert" className={styles.error}>
          {texts.errors[otherError]}
        </p>
      )}

      <section className={own.section}>
        <h2>{texts.add}</h2>
        {/* A new key per answer: React empties a form after its action. */}
        <form key={added.id} action={action} className={styles.form}>
          <input type="hidden" name="intent" value="add" />
          <label htmlFor="country">{messages.signIn.country}</label>
          <select
            id="country"
            name="country"
            className={styles.field}
            defaultValue={added.country}
          >
            {countries.map(({ code, label }) => (
              <option key={code} value={code}>
                {label}
              </option>
            ))}
          </select>
          <label htmlFor="phone">{messages.signIn.phone}</label>
          <input
            ref={input}
            id="phone"
            name="phone"
            type="tel"
            dir="ltr"
            autoComplete="off"
            className={styles.field}
            defaultValue={added.phone}
            required
            aria-invalid={addError === "invalidPhone" || undefined}
            aria-describedby={addError ? "add-error" : undefined}
          />
          {addError && (
            <p id="add-error" className={styles.error} role="alert">
              {texts.errors[addError]}
            </p>
          )}
          <button type="submit" className={styles.primary} disabled={pending}>
            {texts.addButton}
          </button>
        </form>
      </section>

      {section(texts.received, texts.receivedEmpty, incoming, (id) => (
        <>
          {button("accept", id, texts.accept, styles.primary)}
          {button("decline", id, texts.decline, styles.secondary)}
          {confirm("blockSender", id, texts.block, texts.blockQuestion, texts.blockConfirm)}
        </>
      ))}
      {section(
        texts.sent,
        texts.sentEmpty,
        outgoing,
        (id) => button("cancel", id, texts.cancel, styles.secondary),
        texts.waiting,
      )}
      {section(texts.list, texts.listEmpty, contacts, (id) => (
        <>
          {confirm("remove", id, texts.remove, texts.removeQuestion, texts.removeConfirm)}
          {confirm("blockContact", id, texts.block, texts.blockQuestion, texts.blockConfirm)}
        </>
      ))}
      {section(texts.blocked, texts.blockedEmpty, blocked, (id) =>
        button("unblock", id, texts.unblock, styles.secondary),
      )}
    </>
  );
}
