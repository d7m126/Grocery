import { getCountries, getCountryCallingCode } from "libphonenumber-js/max";

import type { Locale } from "@/i18n/locales";

export type CountryOption = { code: string; label: string };

/** Every country with its calling code, named and sorted in the language. */
export function countryOptions(locale: Locale): CountryOption[] {
  const names = new Intl.DisplayNames([locale], {
    type: "region",
    fallback: "none",
  });

  return getCountries()
    .flatMap((code) => {
      const name = names.of(code);
      // The isolate marks keep "+966" left to right inside Arabic text.
      return name
        ? [{ code, name, label: `${name} (\u2066+${getCountryCallingCode(code)}\u2069)` }]
        : [];
    })
    .sort((a, b) => a.name.localeCompare(b.name, locale))
    .map(({ code, label }) => ({ code, label }));
}
