"use client";

// The rows with counts of what waits for an answer, kept current as on the tabs.
import Link from "next/link";

import { useCounts } from "@/components/badges";
import { ChevronIcon, ContactsIcon, HouseholdIcon } from "@/components/icons";
import { useLocale, useMessages } from "@/i18n/client";
import { formatCount, formatNumber } from "@/lists/format";

import styles from "./page.module.css";

export function PeopleRows({
  contacts,
  household,
}: Readonly<{ contacts: number; household: { name: string; members: number } | null }>) {
  const messages = useMessages();
  const texts = messages.profile;
  const locale = useLocale();
  const counts = useCounts();

  const badge = (count: number) =>
    count > 0 && (
      <span className={styles.count} aria-hidden="true">
        <bdi dir="ltr">{formatNumber(locale, count)}</bdi>
      </span>
    );
  const chevron = (
    <span className={styles.chevron}>
      <ChevronIcon />
    </span>
  );

  return (
    <>
      <Link href="/contacts" className={styles.row}>
        <span className={styles.circle}>
          <ContactsIcon />
        </span>
        <span className={styles.texts}>
          <span className={styles.name}>{messages.contacts.title}</span>
          <span className={styles.detail}>
            {formatCount(locale, contacts, texts.people)}
            {counts.profile > 0 &&
              ` · ${formatCount(locale, counts.profile, texts.newRequests)}`}
          </span>
        </span>
        {/* The text above says how many. */}
        {badge(counts.profile)}
        {chevron}
      </Link>
      <Link href="/household" className={styles.row}>
        <span className={styles.circle}>
          <HouseholdIcon />
        </span>
        <span className={styles.texts}>
          <span className={styles.name}>{messages.household.title}</span>
          <span className={styles.detail}>
            {household ? (
              <>
                <bdi>{household.name}</bdi>
                {` · ${formatCount(locale, household.members, texts.people)}`}
              </>
            ) : (
              texts.noHousehold
            )}
          </span>
          {counts.household > 0 && (
            <span className={styles.hidden}>
              {formatCount(locale, counts.household, messages.badges.household)}
            </span>
          )}
        </span>
        {badge(counts.household)}
        {chevron}
      </Link>
    </>
  );
}
