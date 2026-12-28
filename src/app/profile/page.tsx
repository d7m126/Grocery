import type { Metadata } from "next";
import Link from "next/link";

import { formatPhone } from "@/auth/phone";
import { requireUser } from "@/auth/session";
import { ChevronIcon, HistoryIcon, LanguageIcon } from "@/components/icons";
import { InstallApp } from "@/components/install-app";
import { PageHeader } from "@/components/page-header";
import { PageOwner } from "@/components/page-owner";
import { SignOut } from "@/components/sign-out";
import { listContacts } from "@/contacts/contacts";
import { householdSummary } from "@/household/household";
import { setLocale } from "@/i18n/actions";
import { messages } from "@/i18n/messages";
import { getLocale, getMessages } from "@/i18n/server";

import { NameCard } from "./name-card";
import styles from "./page.module.css";
import { PeopleRows } from "./people-rows";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getMessages()).profile.title };
}

export default async function ProfilePage() {
  const { id, phone, name } = await requireUser("/profile");
  const locale = await getLocale();
  const { profile, languageName } = await getMessages();
  const [contacts, household] = await Promise.all([listContacts(id), householdSummary(id)]);
  const other = locale === "ar" ? "en" : "ar";
  const chevron = (
    <span className={styles.chevron}>
      <ChevronIcon />
    </span>
  );

  return (
    <>
      <PageOwner userId={id} />
      <PageHeader>{profile.title}</PageHeader>
      <div className={styles.list}>
        <NameCard name={name} phone={formatPhone(phone)} />
        <PeopleRows contacts={contacts.length} household={household} />
        <Link href="/inbox" className={styles.row}>
          <span className={styles.circle}>
            <HistoryIcon />
          </span>
          <span className={styles.texts}>
            <span className={styles.name}>{profile.history}</span>
            <span className={styles.detail}>{profile.historyText}</span>
          </span>
          {chevron}
        </Link>
        {/* A form, so that it also works without JavaScript. */}
        <form action={setLocale}>
          <input type="hidden" name="locale" value={other} />
          <button type="submit" className={styles.row}>
            <span className={styles.circle}>
              <LanguageIcon />
            </span>
            <span className={styles.texts}>
              <span className={styles.name}>{profile.language}</span>
              <span className={styles.detail}>{languageName}</span>
            </span>
            {/* Says what the button switches to. */}
            <span className={styles.hidden} lang={other}>
              {messages[other].languageName}
            </span>
            {chevron}
          </button>
        </form>
        <InstallApp />
        <SignOut />
      </div>
    </>
  );
}
