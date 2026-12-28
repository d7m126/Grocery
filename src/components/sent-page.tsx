import styles from "@/app/lists/lists.module.css";
import { getLocale, getMessages } from "@/i18n/server";
import { formatAmount, formatDate } from "@/lists/format";
import type { getSentList } from "@/sending/sent";

import { PageHeader } from "./page-header";
import header from "./page-header.module.css";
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

  // Waiting and unfinished lists are on the Lists page, the others in History.
  const past = list.status === "declined" || list.finished;

  return (
    <>
      <PageHeader
        back={past ? `/${side}` : "/"}
        end={
          side === "sent" && (
            <span className={header.end}>
              {texts.to} <bdi>{list.person}</bdi>
            </span>
          )
        }
      >
        <bdi>{list.name}</bdi>
      </PageHeader>
      {side === "inbox" && (
        <p className={styles.wrap}>
          {texts.from} <bdi>{list.person}</bdi>
        </p>
      )}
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
