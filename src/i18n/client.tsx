"use client";

import { createContext, useContext } from "react";

import { defaultLocale, type Locale } from "./locales";
import { messages } from "./messages";

const LocaleContext = createContext<Locale>(defaultLocale);

export function LocaleProvider({
  locale,
  children,
}: Readonly<{ locale: Locale; children: React.ReactNode }>) {
  return <LocaleContext value={locale}>{children}</LocaleContext>;
}

export function useLocale() {
  return useContext(LocaleContext);
}

export function useMessages() {
  return messages[useLocale()];
}
