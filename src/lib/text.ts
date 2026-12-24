// Checks for text that people type and others may see: names and notes.

// Control characters, line breaks, and the characters that embed, override or
// isolate the text direction.
const FORBIDDEN = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/u;

// Counted as letters or symbols, but show nothing. U+2800 is the blank Braille
// pattern.
const BLANK = /[\p{Default_Ignorable_Code_Point}\u2800]/u;

const isVisible = (char: string) => /[\p{L}\p{N}\p{P}\p{S}]/u.test(char) && !BLANK.test(char);

export type TextError = "required" | "tooLong" | "invalid";

/**
 * The text to save. Length is counted in characters as people see them, so
 * Arabic vowel marks do not count on their own. `maxCodePoints` stops endless
 * combining marks from hiding behind a short character count.
 */
export function parseText(
  input: string,
  maxLength: number,
  maxCodePoints: number,
): { text: string } | { error: TextError } {
  // Invisible direction marks often come along when text is pasted.
  const text = input.replace(/[\u061c\u200e\u200f]/g, "").normalize("NFC").trim();
  if (FORBIDDEN.test(text)) return { error: "invalid" };

  const codePoints = [...text];
  if (!codePoints.some(isVisible)) return { error: "required" };
  if (
    codePoints.length > maxCodePoints ||
    [...new Intl.Segmenter().segment(text)].length > maxLength
  ) {
    return { error: "tooLong" };
  }
  return { text };
}
