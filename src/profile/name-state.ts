import type { NameError } from "./name";

/** What the name form shows. Errors are keys, so they follow the language. */
export type NameState = {
  /** Changes with every answer, to restart the form. */
  id: number;
  name: string;
  error?: NameError | "unavailable" | "reload";
  saved?: boolean;
};
