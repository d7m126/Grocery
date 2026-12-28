import type { Messages } from "@/i18n/messages";

import type { ItemValues } from "./item";

type ListError = keyof Messages["lists"]["errors"];

/** What the "new list" form shows. Success opens the list instead. */
export type NewListState = {
  /** Changes with every answer, to move the focus. */
  id: number;
  name: string;
  /** The choice of who it is for: the household's ID, or empty. */
  household?: string;
  /** Sent with the form, so that sending it twice makes one list. */
  key: string;
  error?: ListError;
};

export type ListIntent = "rename" | "deleteList" | "add" | "edit" | "remove";

/** What a list page says after an action. */
export type ListState = {
  /** Changes with every answer, to move the focus. */
  id: number;
  /** Which form the answer belongs to. */
  intent?: ListIntent;
  itemId?: string;
  /** What was typed, kept when there is an error. */
  values: ItemValues;
  /** For the add form; see NewListState. */
  key: string;
  done?: keyof Messages["lists"]["done"];
  error?: ListError;
};
