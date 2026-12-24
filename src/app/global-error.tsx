"use client"; // Error boundaries must be client components.

import { direction, locales } from "@/i18n/locales";
import { messages } from "@/i18n/messages";

import "./globals.css";
import styles from "./message-page.module.css";

// Shown only when the layout itself fails. The chosen language is not known
// here, so it shows every language.
export default function GlobalError({
  retry,
}: Readonly<{ retry: () => void }>) {
  return (
    <html lang="ar" dir="rtl">
      <body>
        <title>{locales.map((l) => messages[l].error.title).join(" | ")}</title>
        {locales.map((locale) => (
          <section
            key={locale}
            lang={locale}
            dir={direction(locale)}
            className={styles.section}
          >
            <h1>{messages[locale].error.title}</h1>
            <p>{messages[locale].error.text}</p>
            <button
              type="button"
              className={styles.action}
              onClick={() => retry()}
            >
              {messages[locale].error.retry}
            </button>
          </section>
        ))}
      </body>
    </html>
  );
}
