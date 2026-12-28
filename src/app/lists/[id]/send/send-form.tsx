"use client";

import Link from "next/link";
import {
  useActionState,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react";

import card from "@/app/profile/page.module.css";
import styles from "@/app/sign-in/sign-in-form.module.css";
import bar from "@/components/bottom-bar.module.css";
import big from "@/components/buttons.module.css";
import { EmptyState } from "@/components/empty-state";
import { ContactsIcon, PlusIcon, SendIcon } from "@/components/icons";
import { usePendingAdds } from "@/components/pending-adds";
import { useLocale, useMessages } from "@/i18n/client";
import { mayFocus } from "@/lib/focus";
import { formatCount } from "@/lists/format";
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

const never = () => () => {};

export function SendForm({
  listId,
  newKey,
  contacts,
}: Readonly<{
  listId: string;
  newKey: string;
  contacts: { id: string; name: string; phone: string }[];
}>) {
  const locale = useLocale();
  const { sending: texts, contacts: contactTexts, lists } = useMessages();
  const [state, action, pending] = useActionState(send, {
    id: 0,
    to: [],
  } satisfies SendState);
  // The copy would miss items that are still on their way.
  const saving = usePendingAdds().pending > 0;
  const form = useRef<HTMLFormElement>(null);
  const message = useRef<HTMLParagraphElement>(null);
  const key = useRef<string>(undefined);
  // Who is ticked, for the button. Without JavaScript it names nobody.
  const hydrated = useSyncExternalStore(
    never,
    () => true,
    () => false,
  );
  const [ticked, setTicked] = useState<string[]>([]);
  const readTicked = () =>
    setTicked(
      Array.from(
        form.current?.querySelectorAll<HTMLInputElement>('input[name="to"]:checked') ?? [],
        (box) => box.value,
      ),
    );

  useEffect(() => {
    if (state.id && mayFocus(form.current)) message.current?.focus();
  }, [state]);

  // From the boxes themselves: one may have been ticked before this loaded, and
  // the choices change when a contact is gone.
  useEffect(readTicked, [state, contacts]);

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
        {error}
        <EmptyState
          icon={<ContactsIcon />}
          title={texts.noContactsTitle}
          text={texts.noContacts}
        >
          <Link href="/contacts" className={`${styles.primary} ${big.big}`}>
            <PlusIcon />
            {contactTexts.add}
          </Link>
        </EmptyState>
      </>
    );
  }

  const one = ticked.length === 1 && contacts.find((person) => person.id === ticked[0]);
  const [before, after] = texts.sendTo.split("%");
  const label = !hydrated || !ticked.length ? (
    lists.send
  ) : one ? (
    <span>
      {before}
      <bdi>{one.name}</bdi>
      {after}
    </span>
  ) : (
    formatCount(locale, ticked.length, texts.sendToMany)
  );

  return (
    // A new form per answer: React empties a form after its action.
    <form
      key={state.id}
      ref={form}
      action={action}
      onSubmit={submit}
      onChange={readTicked}
      className={own.form}
    >
      <input type="hidden" name="listId" value={listId} />
      <input type="hidden" name="key" defaultValue={newKey} />
      <fieldset
        className={own.choices}
        aria-describedby={state.error ? "send-error" : undefined}
      >
        <legend>{texts.choose}</legend>
        {contacts.map(({ id, name, phone }) => (
          <label key={id} className={own.choice}>
            <span className={card.circle} aria-hidden="true">
              {Array.from(name)[0]?.toUpperCase()}
            </span>
            <span className={own.person}>
              <bdi className={card.name}>{name}</bdi>
              <bdi dir="ltr" className={own.phone}>
                {phone}
              </bdi>
            </span>
            <input
              type="checkbox"
              name="to"
              value={id}
              // The only contact is ticked from the start.
              defaultChecked={state.id ? state.to.includes(id) : contacts.length === 1}
            />
          </label>
        ))}
      </fieldset>
      <Link href="/contacts" className={own.add}>
        <PlusIcon />
        {texts.addPerson}
      </Link>
      {error}
      <div className={bar.bar} data-bottom-bar="">
        {saving && (
          <p role="status" className={styles.hint}>
            {texts.saving}
          </p>
        )}
        <button
          type="submit"
          className={`${styles.primary} ${big.big} ${own.send}`}
          disabled={pending || saving}
        >
          <SendIcon />
          {label}
        </button>
      </div>
    </form>
  );
}
