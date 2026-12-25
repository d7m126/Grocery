import Link from "next/link";

import styles from "@/app/lists/lists.module.css";
import { getLocale, getMessages } from "@/i18n/server";
import { formatAmount, formatDate } from "@/lists/format";
import type { getSentList } from "@/sending/sent";

import { SentButtons } from "./sent-buttons";
import { ShoppingList } from "./shopping-list";

/** The page of one received or sent list. */
export async function SentPage({
  side,
  list,
}: Readonly<{
  side: "inbox" | "sent";
  list: NonNullable<Awaited<ReturnType<typeof getSentList>>>;
}>) {
  const locale = await getLocale();
  const { sending: texts, lists } = await getMessages();

  return (
    <>
      <Link href={`/${side}`} className={styles.back}>
        {side === "inbox" ? texts.backToInbox : texts.backToSent}
      </Link>
      <h1 className={styles.title}>
        <bdi>{list.name}</bdi>
      </h1>
      <p className={styles.wrap}>
        {side === "inbox" ? texts.from : texts.to} <bdi>{list.person}</bdi>
      </p>
      <ShoppingList
        side={side}
        id={list.id}
        name={list.name}
        date={formatDate(locale, list.createdAt)}
        status={list.status}
        finished={list.finished}
        version={list.version}
        items={list.items.map((item) => ({
          id: item.id,
          name: item.name,
          amount: formatAmount(locale, item, lists.units),
          note: item.note,
          mark: item.mark,
        }))}
      >
        <SentButtons side={side} id={list.id} status={list.status} />
      </ShoppingList>
    </>
  );
}
