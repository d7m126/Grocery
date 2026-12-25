import type { Metadata, Viewport } from "next";
import { unstable_rethrow } from "next/navigation";

import { getCurrentUser } from "@/auth/session";
import { BottomNav } from "@/components/bottom-nav";
import { LanguageSwitch } from "@/components/language-switch";
import { FailedAdds, PendingAdds } from "@/components/pending-adds";
import { FailedMarks, PendingMarks } from "@/components/pending-marks";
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

// Only decides what to show; pages that need a user call requireUser. An
// unreachable database must not take down the 404 and error pages: then the
// result is undefined.
async function signedInUserId() {
  try {
    return (await getCurrentUser())?.id ?? null;
  } catch (error) {
    unstable_rethrow(error);
    console.error("Could not check the session:", error);
    return undefined;
  }
}

export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const locale = await getLocale();
  const messages = await getMessages();
  const userId = await signedInUserId();

  return (
    <html lang={locale} dir={direction(locale)}>
      <body>
        <LocaleProvider locale={locale}>
          <PendingAdds userId={userId}>
            <PendingMarks userId={userId}>
              <header className={styles.header}>
                <div className={styles.headerContent}>
                  <span className={styles.appName}>{messages.appName}</span>
                  <LanguageSwitch locale={locale} />
                </div>
                <FailedAdds />
                <FailedMarks />
              </header>
              <main className={styles.main}>{children}</main>
              {userId && <BottomNav />}
            </PendingMarks>
          </PendingAdds>
        </LocaleProvider>
      </body>
    </html>
  );
}
