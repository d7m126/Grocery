import { useEffect, useRef } from "react";

import own from "@/app/lists/lists.module.css";
import styles from "@/app/sign-in/sign-in-form.module.css";
import { useMessages } from "@/i18n/client";
import {
  CODE_POINTS_PER_CHARACTER,
  MAX_ITEM_NAME_LENGTH,
  MAX_NOTE_LENGTH,
  UNITS,
  type ItemValues,
} from "@/lists/item";
import type { ListState } from "@/lists/state";

type Error = ListState["error"];

const nameErrors: Error[] = ["itemNameRequired", "itemNameTooLong", "nameInvalid"];
const noteErrors: Error[] = ["noteTooLong", "noteInvalid"];

/** Which field an error is about, if any. */
export const fieldOf = (error: Error) => {
  if (nameErrors.includes(error)) return "name";
  if (noteErrors.includes(error)) return "note";
  return error === "quantity" ? "quantity" : undefined;
};

const invalid = (field: string, error: Error, errorId: string) =>
  fieldOf(error) === field
    ? { "aria-invalid": true, "aria-describedby": errorId }
    : undefined;

type Props = Readonly<{
  /** Makes the field IDs unique on the page. */
  id: string;
  values: ItemValues;
  error: Error;
}>;

export function NameField({
  id,
  values,
  error,
  ...input
}: Props & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...input}
      id={`${id}-name`}
      name="name"
      type="text"
      dir="auto"
      autoComplete="off"
      // Only a guard: characters are counted by the server.
      maxLength={MAX_ITEM_NAME_LENGTH * CODE_POINTS_PER_CHARACTER}
      className={styles.field}
      defaultValue={values.name}
      required
      {...invalid("name", error, `${id}-error`)}
    />
  );
}

/** Quantity, unit and note. `version` changes with every answer. */
export function DetailFields({
  id,
  values,
  error,
  version,
  readOnly,
}: Props & { version: number; readOnly?: boolean }) {
  const texts = useMessages().lists;
  const select = useRef<HTMLSelectElement>(null);

  // A select cannot be read-only, and a disabled one loses the focus and is not
  // sent, so the other units are disabled instead.
  useEffect(() => {
    for (const option of select.current!.options) {
      option.disabled = Boolean(readOnly) && !option.selected;
    }
  });

  return (
    <>
      <div className={own.pair}>
        <div className={own.group}>
          <label htmlFor={`${id}-quantity`}>{texts.quantity}</label>
          <input
            id={`${id}-quantity`}
            name="quantity"
            type="text"
            inputMode="decimal"
            dir="ltr"
            autoComplete="off"
            maxLength={20}
            className={styles.field}
            defaultValue={values.quantity}
            readOnly={readOnly}
            {...invalid("quantity", error, `${id}-error`)}
          />
        </div>
        <div className={own.group}>
          <label htmlFor={`${id}-unit`}>{texts.unit}</label>
          {/* A new key: resetting a form does not follow a select's new default. */}
          <select
            key={`${version}-${values.unit}`}
            ref={select}
            id={`${id}-unit`}
            name="unit"
            className={styles.field}
            defaultValue={values.unit}
          >
            <option value="">{texts.noUnit}</option>
            {UNITS.map((unit) => (
              <option key={unit} value={unit}>
                {texts.units[unit].name}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className={own.group}>
        <label htmlFor={`${id}-note`}>{texts.note}</label>
        <input
          id={`${id}-note`}
          name="note"
          type="text"
          dir="auto"
          autoComplete="off"
          maxLength={MAX_NOTE_LENGTH * CODE_POINTS_PER_CHARACTER}
          className={styles.field}
          defaultValue={values.note}
          readOnly={readOnly}
          {...invalid("note", error, `${id}-error`)}
        />
      </div>
    </>
  );
}
