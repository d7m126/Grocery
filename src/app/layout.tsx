import type { Metadata, Viewport } from "next";

import { BottomNav } from "@/components/bottom-nav";
import { LanguageSwitch } from "@/components/language-switch";
import { LocaleProvider } from "@/i18n/client";
import { direction } from "@/i18n/locales";
import { getLocale, getMessages } from "@/i18n/server";

import "./globals.css";
import styles from "./layout.module.css";

export async function generateMetadata(): Promise<Metadata> {
  const { appName, description } = await getMessages();

  return {
    title: { default: appName, template: `%s | ${appName}` },
    description,
  };
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Needed for the safe-area insets to have values.
  viewportFit: "cover",
};

export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const locale = await getLocale();
  const messages = await getMessages();

  return (
    <html lang={locale} dir={direction(locale)}>
      <body>
        <LocaleProvider locale={locale}>
          <header className={styles.header}>
            <div className={styles.headerContent}>
              <span className={styles.appName}>{messages.appName}</span>
              <LanguageSwitch locale={locale} />
            </div>
          </header>
          <main className={styles.main}>{children}</main>
          <BottomNav />
        </LocaleProvider>
      </body>
    </html>
  );
}
