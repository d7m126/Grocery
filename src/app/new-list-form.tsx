"use client";

import { useActionState, useEffect, useRef } from "react";

import rows from "@/app/contacts/page.module.css";
import styles from "@/app/sign-in/sign-in-form.module.css";
import { useMessages } from "@/i18n/client";
import { mayFocus } from "@/lib/focus";
import { createListAction } from "@/lists/actions";
import { CODE_POINTS_PER_CHARACTER, MAX_LIST_NAME_LENGTH } from "@/lists/item";
import type { NewListState } from "@/lists/state";
import { caught } from "@/sending/caught";

// Only on the household page: a call that fails leaves the form as it is.
const createShared = caught<NewListState>(createListAction, (formData, error) => ({
  id: Date.now(),
  name: String(formData.get("name") ?? ""),
  key: String(formData.get("key") ?? ""),
  error,
}));

/** With `household`, the list is that household's. */
export function NewListForm({
  newKey,
  household,
}: Readonly<{ newKey: string; household?: string }>) {
  const texts = useMessages().lists;
  const [state, action, pending] = useActionState(household ? createShared : createListAction, {
    id: 0,
    name: "",
    key: newKey,
  } satisfies NewListState);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (state.id && mayFocus(input.current?.form)) input.current?.focus();
  }, [state.id]);

  return (
    <form action={action} className={`${styles.form} ${rows.section}`}>
      <input type="hidden" name="key" value={state.key} />
      {household && <input type="hidden" name="household" value={household} />}
      <label htmlFor="list-name">{texts.newName}</label>
      <input
        ref={input}
        id="list-name"
        name="name"
        type="text"
        dir="auto"
        autoComplete="off"
        // Only a guard: characters are counted by the server.
        maxLength={MAX_LIST_NAME_LENGTH * CODE_POINTS_PER_CHARACTER}
        className={styles.field}
        // React resets the form after its action, to this.
        defaultValue={state.name}
        required
        // Kept while sending, so that nothing typed then is lost by the reset.
        readOnly={pending}
        aria-invalid={
          state.error === "listNameRequired" ||
          state.error === "listNameTooLong" ||
          state.error === "nameInvalid" ||
          undefined
        }
        aria-describedby={state.error ? "list-name-error" : undefined}
      />
      {state.error && (
        <p id="list-name-error" className={styles.error} role="alert">
          {/* A new one for every answer, so that the same error is announced again. */}
          <span key={state.id}>{texts.errors[state.error]}</span>
        </p>
      )}
      <button type="submit" className={styles.primary} disabled={pending}>
        {texts.create}
      </button>
    </form>
  );
}
