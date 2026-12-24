// What a list and an item may hold. Used by the server and by the forms.
import { toAsciiDigits } from "@/auth/digits";
import type { Unit } from "@/generated/prisma/enums";
import { parseText } from "@/lib/text";

export const MAX_LIST_NAME_LENGTH = 60;
export const MAX_ITEM_NAME_LENGTH = 80;
export const MAX_NOTE_LENGTH = 200;
export const MAX_QUANTITY = 100_000;
// Code points allowed per visible character, as for display names.
export const CODE_POINTS_PER_CHARACTER = 4;

export const UNITS = [
  "piece",
  "kg",
  "g",
  "litre",
  "ml",
  "pack",
  "box",
  "bottle",
  "can",
  "bag",
  "dozen",
] as const satisfies readonly Unit[];

/** 32 or more hex digits in the form of an ID. */
export const asUuid = (hex: string) =>
  hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/, "$1-$2-$3-$4-$5");

/** The item form, as typed. */
export type ItemValues = { name: string; quantity: string; unit: string; note: string };

export const emptyItem: ItemValues = { name: "", quantity: "", unit: "", note: "" };

export type Item = {
  name: string;
  /** A decimal number as text, so that it stays exact. */
  quantity: string | null;
  unit: Unit | null;
  note: string | null;
};

export type ItemError =
  | "itemNameRequired"
  | "itemNameTooLong"
  | "nameInvalid"
  | "quantity"
  | "noteTooLong"
  | "noteInvalid";

const text = (input: string, max: number) =>
  parseText(input, max, max * CODE_POINTS_PER_CHARACTER);

export function parseListName(
  input: string,
): { name: string } | { error: "listNameRequired" | "listNameTooLong" | "nameInvalid" } {
  const result = text(input, MAX_LIST_NAME_LENGTH);
  if (!("error" in result)) return { name: result.text };
  const errors = {
    required: "listNameRequired",
    tooLong: "listNameTooLong",
    invalid: "nameInvalid",
  } as const;
  return { error: errors[result.error] };
}

/**
 * A positive number with up to 3 decimals, in any of the digits people type.
 * "" is no quantity. A comma is refused: it can also separate thousands.
 */
function parseQuantity(input: string): { quantity: string | null } | { error: "quantity" } {
  const typed = toAsciiDigits(input.replace(/[\u061c\u200e\u200f]/g, ""))
    .replace("\u066b", ".")
    .trim();
  if (!typed) return { quantity: null };
  if (!/^(\d+(\.\d{0,3})?|\.\d{1,3})$/.test(typed)) return { error: "quantity" };
  const value = Number(typed);
  if (value <= 0 || value > MAX_QUANTITY) return { error: "quantity" };
  return { quantity: String(value) };
}

export function parseItem(values: ItemValues): { item: Item } | { error: ItemError } {
  const name = text(values.name, MAX_ITEM_NAME_LENGTH);
  if ("error" in name) {
    const errors = {
      required: "itemNameRequired",
      tooLong: "itemNameTooLong",
      invalid: "nameInvalid",
    } as const;
    return { error: errors[name.error] };
  }

  const quantity = parseQuantity(values.quantity);
  if ("error" in quantity) return quantity;

  const note = text(values.note, MAX_NOTE_LENGTH);
  // "required" here means there is nothing to see: no note.
  if ("error" in note && note.error !== "required") {
    return { error: note.error === "tooLong" ? "noteTooLong" : "noteInvalid" };
  }

  return {
    item: {
      name: name.text,
      quantity: quantity.quantity,
      // Anything else was not chosen in the form.
      unit: UNITS.find((unit) => unit === values.unit) ?? null,
      note: "text" in note ? note.text : null,
    },
  };
}
