import { parseText, type TextError } from "@/lib/text";

export const MAX_NAME_LENGTH = 50;
export const MAX_NAME_CODE_POINTS = 200;

export type NameError = TextError;

/** The display name to save. */
export function parseName(input: string): { name: string } | { error: NameError } {
  const result = parseText(input, MAX_NAME_LENGTH, MAX_NAME_CODE_POINTS);
  return "error" in result ? result : { name: result.text };
}
