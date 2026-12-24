import { setLocale } from "@/i18n/actions";
import type { Locale } from "@/i18n/locales";
import { messages } from "@/i18n/messages";

import styles from "./language-switch.module.css";

/** A form, so that it also works before (or without) JavaScript. */
export function LanguageSwitch({ locale }: Readonly<{ locale: Locale }>) {
  const other: Locale = locale === "ar" ? "en" : "ar";

  return (
    <form action={setLocale}>
      <input type="hidden" name="locale" value={other} />
      <button type="submit" className={styles.button} lang={other}>
        {messages[other].languageName}
      </button>
    </form>
  );
}
