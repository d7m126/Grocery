"use client";

import { useActionState, useEffect, useRef } from "react";

import styles from "@/app/sign-in/sign-in-form.module.css";
import big from "@/components/buttons.module.css";
import { CartIcon, HouseholdIcon } from "@/components/icons";
import { useMessages } from "@/i18n/client";
import { mayFocus } from "@/lib/focus";
import { createListAction } from "@/lists/actions";
import { CODE_POINTS_PER_CHARACTER, MAX_LIST_NAME_LENGTH } from "@/lists/item";
import type { NewListState } from "@/lists/state";
import { caught } from "@/sending/caught";

import own from "./page.module.css";

// A call that fails leaves the form as it is.
const create = caught<NewListState>(createListAction, (formData, error) => ({
  id: Date.now(),
  name: String(formData.get("name") ?? ""),
  household: String(formData.get("household") ?? ""),
  key: String(formData.get("key") ?? ""),
  error,
}));

/** With `household`, the list can be for that household instead of the user. */
export function NewListForm({
  newKey,
  household,
}: Readonly<{ newKey: string; household: { id: string; name: string } | null }>) {
  const texts = useMessages().lists;
  const [state, action, pending] = useActionState(create, {
    id: 0,
    name: "",
    key: newKey,
  } satisfies NewListState);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (state.id && mayFocus(input.current?.form)) input.current?.focus();
  }, [state.id]);

  const [before, after] = texts.forHouseholdHint.split("%");
  const choices = household && [
    { value: "", Icon: CartIcon, title: texts.forMe, hint: texts.forMeHint },
    {
      value: household.id,
      Icon: HouseholdIcon,
      title: texts.forHousehold,
      hint: (
        <>
          {before}
          <bdi>{household.name}</bdi>
          {after}
        </>
      ),
    },
  ];

  return (
    <form action={action} className={own.form}>
      <input type="hidden" name="key" value={state.key} />
      <label htmlFor="list-name" className={own.label}>
        {texts.newName}
      </label>
      <input
        ref={input}
        id="list-name"
        name="name"
        type="text"
        dir="auto"
        autoComplete="off"
        placeholder={texts.newPlaceholder}
        // Only a guard: characters are counted by the server.
        maxLength={MAX_LIST_NAME_LENGTH * CODE_POINTS_PER_CHARACTER}
        className={`${styles.field} ${own.field}`}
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
      {choices && (
        // New ones for every answer: the reset puts back what they start with.
        <fieldset key={state.id} className={own.choices}>
          <legend className={own.label}>{texts.forWho}</legend>
          {choices.map(({ value, Icon, title, hint }) => (
            <label key={value} className={own.choice}>
              <span className={own.circle}>
                <Icon />
              </span>
              <span className={own.texts}>
                <span className={own.title}>{title}</span>
                <span className={own.hint}>{hint}</span>
              </span>
              <input
                type="radio"
                name="household"
                value={value}
                defaultChecked={value === (state.household ?? "")}
                // None is checked if the choice made before is gone: ask again.
                required
              />
            </label>
          ))}
        </fieldset>
      )}
      <button type="submit" className={`${styles.primary} ${big.big} ${own.create}`} disabled={pending}>
        {texts.create}
      </button>
    </form>
  );
}
