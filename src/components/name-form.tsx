"use client";

import { useActionState, useEffect, useRef } from "react";

import styles from "@/app/sign-in/sign-in-form.module.css";
import { useMessages } from "@/i18n/client";
import { saveNameAction } from "@/profile/actions";
import type { NameState } from "@/profile/name-state";
import { caught } from "@/sending/caught";

import big from "./buttons.module.css";
import sheet from "./sheet.module.css";

// A call that fails leaves the form, with what was typed.
const save = caught<NameState>(saveNameAction, (formData, error) => ({
  id: Date.now(),
  name: String(formData.get("name") ?? ""),
  error,
}));

/**
 * With `next` it goes there after saving; without, it stays and says so. In a
 * sheet, `onSaved` closes it, `onCancel` is its other button and `onSaving`
 * tells when it must stay open.
 */
export function NameForm({
  name,
  next,
  onSaved,
  onCancel,
  onSaving,
}: Readonly<{
  name: string;
  next?: string;
  onSaved?: () => void;
  onCancel?: () => void;
  onSaving?: (saving: boolean) => void;
}>) {
  const texts = useMessages();
  const messages = texts.name;
  const [state, action, pending] = useActionState(save, {
    id: 0,
    name,
  } satisfies NameState);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => onSaving?.(pending), [pending, onSaving]);

  useEffect(() => {
    if (!state.id) return;
    if (state.saved && onSaved) onSaved();
    else input.current?.focus();
  }, [state.id, state.saved, onSaved]);

  return (
    // A new key per answer: React empties a form after its action.
    <form key={state.id} action={action} className={`${styles.form} ${onCancel ? sheet.fields : ""}`}>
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
        aria-invalid={
          state.error && state.error !== "unavailable" && state.error !== "reload"
            ? true
            : undefined
        }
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
      {onCancel ? (
        <div className={sheet.actions}>
          <button type="submit" className={`${styles.primary} ${big.big}`} disabled={pending}>
            {messages.save}
          </button>
          <button
            type="button"
            className={`${big.big} ${big.cancel}`}
            disabled={pending}
            onClick={onCancel}
          >
            {texts.cancel}
          </button>
        </div>
      ) : (
        <button type="submit" className={styles.primary} disabled={pending}>
          {next === undefined ? messages.save : messages.continue}
        </button>
      )}
    </form>
  );
}
