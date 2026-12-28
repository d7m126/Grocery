import type { Messages } from "@/i18n/messages";

type SendingError = keyof Messages["sending"]["errors"];

/** What the "send list" form shows. Success goes to the "Sent" page instead. */
export type SendState = {
  /** Changes with every answer, to move the focus. */
  id: number;
  /** Who was ticked, kept when there is an error. */
  to: string[];
  error?: SendingError;
  /** Who the error is about. */
  person?: string;
};

/** What the page of a received or sent list says after a button. */
export type SentState = {
  id: number;
  done?: "accepted";
  error?: SendingError;
};

/** What a list being shopped says after finishing, reopening or marking. */
export type ShopState = {
  id: number;
  done?: "finished" | "reopened";
  error?: "unmarked" | "refused" | "unavailable" | "reload";
};
