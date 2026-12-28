"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, type FormEvent } from "react";

import rows from "@/app/contacts/page.module.css";
import styles from "@/app/sign-in/sign-in-form.module.css";
import big from "@/components/buttons.module.css";
import { usePendingAdds } from "@/components/pending-adds";
import { useMessages } from "@/i18n/client";
import { mayFocus } from "@/lib/focus";
import { asUuid } from "@/lists/item";
import { sendAction } from "@/sending/actions";
import { caught } from "@/sending/caught";
import type { SendState } from "@/sending/state";

import own from "./send-form.module.css";

// Not crypto.randomUUID, which only exists on HTTPS and localhost.
const randomKey = () =>
  asUuid(
    Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join(""),
  );

// After a failed call the form stays, with its ticks and the same key, so that
// sending again does not repeat what did arrive.
const send = caught<SendState>(sendAction, (formData, error) => ({
  id: Date.now(),
  to: formData.getAll("to").map(String),
  error,
}));

export function SendForm({
  listId,
  newKey,
  contacts,
}: Readonly<{
  listId: string;
  newKey: string;
  contacts: { id: string; name: string; phone: string }[];
}>) {
  const { sending: texts, contacts: contactTexts } = useMessages();
  const [state, action, pending] = useActionState(send, {
    id: 0,
    to: [],
  } satisfies SendState);
  // The copy would miss items that are still on their way.
  const saving = usePendingAdds().pending > 0;
  const form = useRef<HTMLFormElement>(null);
  const message = useRef<HTMLParagraphElement>(null);
  const key = useRef<string>(undefined);

  useEffect(() => {
    if (state.id && mayFocus(form.current)) message.current?.focus();
  }, [state]);

  // Made on sending, not on showing the page: Back can show the page as it was,
  // and sending from it again is meant.
  const submit = (event: FormEvent<HTMLFormElement>) => {
    key.current ??= randomKey();
    (event.currentTarget.elements.namedItem("key") as HTMLInputElement).value = key.current;
  };

  const error = state.error && (
    <p
      id="send-error"
      ref={message}
      tabIndex={-1}
      role="alert"
      // The message can name a person.
      className={`${styles.error} ${own.message}`}
    >
      {texts.errors[state.error]} {state.person && <bdi>{state.person}</bdi>}
    </p>
  );

  // Here rather than on the page, so that removing the only contact does not
  // take away the message about it.
  if (contacts.length === 0) {
    return (
      <>
        <p>{texts.noContacts}</p>
        <Link href="/contacts" className={`${styles.secondary} ${big.big}`}>
          {contactTexts.title}
        </Link>
        {error}
      </>
    );
  }

  return (
    // A new form per answer: React empties a form after its action.
    <form key={state.id} ref={form} action={action} onSubmit={submit} className={styles.form}>
      <input type="hidden" name="listId" value={listId} />
      <input type="hidden" name="key" defaultValue={newKey} />
      <fieldset
        className={own.choices}
        aria-describedby={state.error ? "send-error" : undefined}
      >
        <legend>{texts.choose}</legend>
        {contacts.map(({ id, name, phone }) => (
          <label key={id} className={`${rows.row} ${own.choice}`}>
            <input type="checkbox" name="to" value={id} defaultChecked={state.to.includes(id)} />
            <span className={own.person}>
              <bdi className={rows.name}>{name}</bdi>
              <bdi dir="ltr" className={styles.hint}>
                {phone}
              </bdi>
            </span>
          </label>
        ))}
      </fieldset>
      {error}
      {saving && (
        <p role="status" className={styles.hint}>
          {texts.saving}
        </p>
      )}
      <button type="submit" className={styles.primary} disabled={pending || saving}>
        {texts.send}
      </button>
    </form>
  );
}
