import Link from "next/link";
import type { ReactNode } from "react";

import card from "@/app/profile/page.module.css";
import form from "@/app/sign-in/sign-in-form.module.css";
import { requireUser } from "@/auth/session";
import big from "@/components/buttons.module.css";
import { EmptyState } from "@/components/empty-state";
import {
  CartIcon,
  ChevronIcon,
  ContactsIcon,
  HouseholdIcon,
  ListsIcon,
  PlusIcon,
} from "@/components/icons";
import { LiveStamp } from "@/components/live";
import { PageHeader } from "@/components/page-header";
import { PageOwner } from "@/components/page-owner";
import { ActionNote } from "@/components/sent-overview";
import { getLocale, getMessages } from "@/i18n/server";
import { formatCount, formatNumber } from "@/lists/format";
import { listsOverview } from "@/lists/overview";

import styles from "./lists.module.css";
import { ReceivedLists } from "./received-lists";

const initial = (name: string) => Array.from(name)[0]?.toUpperCase() ?? "";

// No title here: the home page uses the app name from the layout.
export default async function ListsPage({
  searchParams,
}: Readonly<{ searchParams: Promise<{ note?: string | string[] }> }>) {
  const user = await requireUser("/");
  const locale = await getLocale();
  const { lists: texts, sending, shopping, household, contacts } = await getMessages();
  const { received, mine, sent, household: shared, stamp } = await listsOverview(user.id);

  const count = (items: number) => formatCount(locale, items, texts.itemCount);
  const progress = (done: number, total: number) =>
    shopping.progress
      .replace("#", formatNumber(locale, done))
      .replace("%", formatNumber(locale, total));

  /** A section of links to lists. */
  const section = (
    title: string,
    cards: { id: string; href: string; circle: ReactNode; name: string; detail: ReactNode }[],
  ) =>
    cards.length > 0 && (
      <section className={styles.section}>
        <h2>{title}</h2>
        <ul className={styles.cards}>
          {cards.map(({ id, href, circle, name, detail }) => (
            <li key={id}>
              <Link href={href} className={card.row}>
                <span className={card.circle} aria-hidden="true">
                  {circle}
                </span>
                <span className={card.texts}>
                  <span className={card.name}>
                    <bdi>{name}</bdi>
                  </span>
                  <span className={card.detail}>{detail}</span>
                </span>
                <span className={card.chevron}>
                  <ChevronIcon />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    );

  const empty = !received.length && !mine.length && !sent.length && !shared.length;

  return (
    <>
      <PageOwner userId={user.id} />
      <PageHeader>{texts.title}</PageHeader>
      <LiveStamp url="/api/shopping?view=lists" stamp={stamp} />
      <ActionNote note={(await searchParams).note} />
      <ReceivedLists
        lists={received.map(({ id, name, person, status, itemCount, done }) => ({
          id,
          name,
          letter: initial(person),
          waiting: status === "waiting",
          detail: (
            <>
              {sending.from} <bdi>{person}</bdi>
              {" · "}
              {status === "waiting" ? count(itemCount) : progress(done, itemCount)}
            </>
          ),
        }))}
      />
      {section(
        texts.mine,
        mine.map(({ id, name, itemCount }) => ({
          id,
          name,
          href: `/lists/${id}`,
          circle: <CartIcon />,
          detail: count(itemCount),
        })),
      )}
      {section(
        texts.sentByYou,
        sent.map(({ id, name, person, status, total, done }) => ({
          id,
          name,
          href: `/sent/${id}`,
          circle: initial(person),
          detail: (
            <>
              {sending.to} <bdi>{person}</bdi>
              {" · "}
              {status === "waiting" ? sending.waitingForAnswer : progress(done, total)}
              {status === "accepted" && (
                // The text says how much is done.
                <span className={styles.track} aria-hidden="true">
                  <span style={{ inlineSize: `${total ? (done / total) * 100 : 0}%` }} />
                </span>
              )}
            </>
          ),
        })),
      )}
      {section(
        household.title,
        shared.map(({ id, name, itemCount, done }) => ({
          id,
          name,
          href: `/household/lists/${id}`,
          circle: <HouseholdIcon />,
          detail: `${texts.shared} · ${itemCount ? progress(done, itemCount) : count(0)}`,
        })),
      )}
      {empty && (
        <EmptyState icon={<ListsIcon />} title={texts.emptyTitle} text={texts.emptyText}>
          <Link href="/lists/new" className={`${form.primary} ${big.big}`}>
            <PlusIcon />
            {texts.makeList}
          </Link>
          <Link href="/contacts" className={`${form.secondary} ${big.big}`}>
            <ContactsIcon />
            {contacts.add}
          </Link>
        </EmptyState>
      )}
    </>
  );
}
