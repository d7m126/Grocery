import type { Messages } from "@/i18n/messages";

type HouseholdError = keyof Messages["household"]["errors"];

/** What the household page says after an action. */
export type HouseholdState = {
  /** Changes with every answer, to move the focus. */
  id: number;
  /** The error belongs to the form that creates a household. */
  creating?: boolean;
  /** What that form held, kept when there is an error. */
  name: string;
  done?: keyof Messages["household"]["done"];
  error?: HouseholdError;
};

/** What a household list says after clearing, or after marking without JavaScript. */
export type HouseholdListState = {
  id: number;
  done?: "cleared";
  error?: "listGone" | "itemGone" | "unavailable" | "reload";
};
