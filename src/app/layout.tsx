import type { Metadata, Viewport } from "next";
import { unstable_rethrow } from "next/navigation";

import { waitingCounts } from "@/alerts/counts";
import { noCounts } from "@/alerts/header";
import { getCurrentUser, type SessionUser } from "@/auth/session";
import { Badges } from "@/components/badges";
import { BottomNav } from "@/components/bottom-nav";
import { InstallPrompt } from "@/components/install-app";
import { LanguageSwitch } from "@/components/language-switch";
import { FailedAdds, PendingAdds } from "@/components/pending-adds";
import { FailedMarks, PendingMarks } from "@/components/pending-marks";
import { SignedOutNotice } from "@/components/signed-out-notice";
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
    // The language is in the address: the browser sends no cookie for it.
    manifest: `/manifest?lang=${await getLocale()}`,
    appleWebApp: { capable: true, title: appName },
  };
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Needed for the safe-area insets to have values.
  viewportFit: "cover",
  // The colour of the header, under the status bar of the installed app.
  themeColor: "#ffffff",
};

// The browser may offer to install the app before React is ready to hear it.
const catchInstallPrompt = `addEventListener("beforeinstallprompt", function (event) {
  event.preventDefault();
  window.installPrompt = event;
});`;

// Only decides what to show; pages that need a user call requireUser. An
// unreachable database must not take down the 404 and error pages: then the
// result is undefined.
async function signedInUser() {
  try {
    return await getCurrentUser();
  } catch (error) {
    unstable_rethrow(error);
    console.error("Could not check the session:", error);
    return undefined;
  }
}

async function tabCounts(user: SessionUser | null | undefined) {
  if (!user || user.name === null) return noCounts;
  try {
    return await waitingCounts(user);
  } catch (error) {
    console.error("Counting for the tabs failed:", error);
    return noCounts;
  }
}

export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const locale = await getLocale();
  const messages = await getMessages();
  const user = await signedInUser();
  const userId = user && user.id;
  const counts = await tabCounts(user);

  return (
    <html lang={locale} dir={direction(locale)}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: catchInstallPrompt }} />
      </head>
      <body>
        <LocaleProvider locale={locale}>
          <Badges userId={userId} initial={counts}>
            <InstallPrompt>
              <PendingAdds userId={userId}>
                <PendingMarks userId={userId}>
                  <header className={styles.header}>
                    <div className={styles.headerContent}>
                      <span className={styles.appName}>{messages.appName}</span>
                      <LanguageSwitch locale={locale} />
                    </div>
                    <FailedAdds />
                    <FailedMarks />
                    <SignedOutNotice />
                  </header>
                  <main className={styles.main}>{children}</main>
                  {userId && <BottomNav />}
                </PendingMarks>
              </PendingAdds>
            </InstallPrompt>
          </Badges>
        </LocaleProvider>
      </body>
    </html>
  );
}
