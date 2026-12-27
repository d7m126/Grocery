// Longer addresses cannot receive mail.
const MAX_LENGTH = 254;

/**
 * The address as it is stored and compared: trimmed and in lower case. Null if
 * it does not look like one. Only ASCII, so that no two characters that look
 * alike make two addresses.
 */
export function normalizeEmail(input: string): string | null {
  const email = input.trim();
  if (email.length > MAX_LENGTH || !/^[!-?A-~]+@[!-?A-~]+\.[!-?A-~]+$/.test(email)) return null;
  return email.toLowerCase();
}
