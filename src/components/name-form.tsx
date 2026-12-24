"use client";

import { useActionState, useEffect, useRef } from "react";

import styles from "@/app/sign-in/sign-in-form.module.css";
import { useMessages } from "@/i18n/client";
import { saveNameAction } from "@/profile/actions";
import type { NameState } from "@/profile/name-state";

/** With `next` it goes there after saving; without, it stays and says so. */
export function NameForm({ name, next }: Readonly<{ name: string; next?: string }>) {
  const messages = useMessages().name;
  const [state, action, pending] = useActionState(saveNameAction, {
    id: 0,
    name,
  } satisfies NameState);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (state.id) input.current?.focus();
  }, [state.id]);

  return (
    // A new key per answer: React empties a form after its action.
    <form key={state.id} action={action} className={styles.form}>
      {next !== undefined && <input type="hidden" name="next" value={next} />}
      <label htmlFor="name">{messages.label}</label>
      <input
        ref={input}
        id="name"
        name="name"
        type="text"
        dir="auto"
        autoComplete="name"
        // Only a guard: characters are counted by the server.
        maxLength={200}
        className={styles.field}
        defaultValue={state.name}
        required
        aria-invalid={state.error && state.error !== "unavailable" ? true : undefined}
        aria-describedby={state.error ? "name-error" : undefined}
      />
      {state.error && (
        <p id="name-error" className={styles.error} role="alert">
          {messages.errors[state.error]}
        </p>
      )}
      {state.saved && (
        <p className={styles.hint} role="status">
          {messages.saved}
        </p>
      )}
      <button type="submit" className={styles.primary} disabled={pending}>
        {next === undefined ? messages.save : messages.continue}
      </button>
    </form>
  );
}
