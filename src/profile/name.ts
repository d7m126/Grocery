export const MAX_NAME_LENGTH = 50;
// Stops endless combining marks from hiding behind a short character count.
export const MAX_NAME_CODE_POINTS = 200;

export type NameError = "required" | "tooLong" | "invalid";

// Control characters, line breaks, and the characters that embed, override or
// isolate the text direction.
const FORBIDDEN = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/u;

// Counted as letters or symbols, but show nothing. U+2800 is the blank Braille
// pattern.
const BLANK = /[\p{Default_Ignorable_Code_Point}\u2800]/u;

const isVisible = (char: string) => /[\p{L}\p{N}\p{P}\p{S}]/u.test(char) && !BLANK.test(char);

/**
 * The display name to save. Length is counted in characters as people see
 * them, so Arabic vowel marks do not count on their own.
 */
export function parseName(input: string): { name: string } | { error: NameError } {
  // Invisible direction marks often come along when text is pasted.
  const name = input.replace(/[\u061c\u200e\u200f]/g, "").normalize("NFC").trim();
  if (FORBIDDEN.test(name)) return { error: "invalid" };

  const codePoints = [...name];
  if (!codePoints.some(isVisible)) return { error: "required" };
  if (
    codePoints.length > MAX_NAME_CODE_POINTS ||
    [...new Intl.Segmenter().segment(name)].length > MAX_NAME_LENGTH
  ) {
    return { error: "tooLong" };
  }
  return { name };
}
