import Link from "next/link";

import rows from "@/app/contacts/page.module.css";
import styles from "@/app/lists/lists.module.css";
import form from "@/app/sign-in/sign-in-form.module.css";
import { getLocale, getMessages } from "@/i18n/server";
import { formatAmount, formatDate } from "@/lists/format";
import type { getSentList } from "@/sending/sent";

import { SentButtons } from "./sent-buttons";

/** The page of one received or sent list, read-only. */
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
      <div className={rows.section}>
        <p className={styles.wrap}>
          {side === "inbox" ? texts.from : texts.to} <bdi>{list.person}</bdi>
        </p>
        <p className={form.hint}>
          <bdi>{formatDate(locale, list.createdAt)}</bdi>
          {" · "}
          {texts.status[list.status]}
        </p>
      </div>
      <SentButtons side={side} id={list.id} status={list.status} />
      <section className={rows.section}>
        <h2>{lists.items}</h2>
        <ul className={rows.list}>
          {list.items.map((item) => {
            const amount = formatAmount(locale, item, lists.units);
            return (
              <li key={item.id} className={rows.row}>
                <p className={rows.name}>
                  <bdi>{item.name}</bdi>
                </p>
                {amount && <p>{amount}</p>}
                {item.note && (
                  <p className={`${form.hint} ${styles.wrap}`} dir="auto">
                    {item.note}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      </section>
    </>
  );
}
