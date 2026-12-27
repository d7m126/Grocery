// For the server: the "max" metadata that tells mobile numbers apart is large.
import {
  isSupportedCountry,
  parsePhoneNumberFromString,
  type CountryCode,
} from "libphonenumber-js/max";

import { toAsciiDigits } from "./digits";

export const defaultCountry: CountryCode = "SA";

export function toCountry(value: unknown): CountryCode {
  return typeof value === "string" && isSupportedCountry(value)
    ? (value as CountryCode)
    : defaultCountry;
}

/**
 * The number in E.164 form, or null if it is not a valid number that can
 * receive an SMS. A number starting with + ignores the chosen country.
 */
export function parseMobile(input: string, country: CountryCode): string | null {
  // Invisible direction marks often come along when a number is pasted.
  const text = toAsciiDigits(input).replace(/\p{Cf}/gu, "").trim();
  if (text.length > 30) return null;

  const phone = parsePhoneNumberFromString(text, {
    defaultCountry: country,
    // The whole text must be a number, not just contain one.
    extract: false,
  });
  if (!phone?.isValid() || phone.ext) return null;

  const type = phone.getType();
  return type === "MOBILE" || type === "FIXED_LINE_OR_MOBILE"
    ? phone.number
    : null;
}

export function formatPhone(phone: string): string {
  return parsePhoneNumberFromString(phone)?.formatInternational() ?? phone;
}

/** What is shown for a person: their number, or the email of a Google account. */
export function formatContact({ phone, email }: { phone: string | null; email: string | null }) {
  return phone ? formatPhone(phone) : (email ?? "");
}
