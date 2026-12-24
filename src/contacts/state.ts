import type { Messages } from "@/i18n/messages";

/** What the contacts page says after an action. */
export type ContactsState = {
  /** Changes with every answer, to restart the form and move the focus. */
  id: number;
  /** The add form keeps what was typed when it has an error. */
  country: string;
  phone: string;
  /** The error belongs to the add form. */
  adding?: boolean;
  done?: keyof Messages["contacts"]["done"];
  error?: keyof Messages["contacts"]["errors"];
};
