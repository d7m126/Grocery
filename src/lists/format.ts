// Numbers and counts in the reader's language. Used on the server, so that the
// browser cannot format them differently.
import type { Locale } from "@/i18n/locales";
import type { Messages } from "@/i18n/messages";

import type { Item } from "./item";

// "ar-SA" writes Arabic digits, like the Arabic texts.
const numberLocales = { en: "en", ar: "ar-SA" } as const;

/** A text for every plural category; "#" stands for the number. */
export type PluralForms = Record<Intl.LDMLPluralRule, string>;

export const formatNumber = (locale: Locale, value: number, useGrouping = true) =>
  new Intl.NumberFormat(numberLocales[locale], {
    maximumFractionDigits: 3,
    useGrouping,
  }).format(value);

export function formatCount(locale: Locale, count: number, forms: PluralForms) {
  // English has no "zero" category, but needs its own words for it.
  const form = count === 0 ? "zero" : new Intl.PluralRules(locale).select(count);
  return forms[form].replace("#", formatNumber(locale, count));
}

/** Such as "2 bottles", "1.5" or "Box", or null when there is neither. */
export function formatAmount(
  locale: Locale,
  { quantity, unit }: Pick<Item, "quantity" | "unit">,
  units: Messages["lists"]["units"],
) {
  if (quantity === null) return unit && units[unit].name;
  if (!unit) return formatNumber(locale, Number(quantity));
  return formatCount(locale, Number(quantity), units[unit]);
}

// The Gregorian calendar: "ar-SA" alone would give Hijri dates.
const dateLocales = { en: "en-GB", ar: "ar-SA-u-ca-gregory" } as const;

/** Such as "24 Dec 2026", as the date is in Saudi Arabia. */
export const formatDate = (locale: Locale, date: Date) =>
  new Intl.DateTimeFormat(dateLocales[locale], {
    dateStyle: "medium",
    timeZone: "Asia/Riyadh",
  }).format(date);
