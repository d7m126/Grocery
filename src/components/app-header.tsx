"use client";

import { usePathname } from "next/navigation";

import styles from "@/app/layout.module.css";
import { useLocale, useMessages } from "@/i18n/client";

import { LanguageSwitch } from "./language-switch";

/**
 * The app's name and the language switch, where someone may be signed out.
 * Other pages have their own header, and the switch is in Profile.
 */
export function AppHeader({ signedIn }: Readonly<{ signedIn: boolean }>) {
  const { appName } = useMessages();
  const locale = useLocale();
  const pathname = usePathname();
  if (signedIn && pathname !== "/sign-in" && pathname !== "/welcome") return null;

  return (
    <header className={styles.headerContent}>
      <span className={styles.appName}>{appName}</span>
      <LanguageSwitch locale={locale} />
    </header>
  );
}
