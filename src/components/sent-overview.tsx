import Link from "next/link";

import rows from "@/app/contacts/page.module.css";
import cards from "@/app/lists/lists.module.css";
import form from "@/app/sign-in/sign-in-form.module.css";
import { getLocale, getMessages } from "@/i18n/server";
import { formatCount, formatDate, formatNumber } from "@/lists/format";

import { Notice } from "./notice";
import styles from "./sent.module.css";

/** The switch between the two views, and what an action left to say. */
export async function SentHeader({
  current,
  note,
}: Readonly<{ current: "/inbox" | "/sent"; note: string | string[] | undefined }>) {
  const { sending: texts } = await getMessages();
  const done =
    typeof note === "string" && Object.hasOwn(texts.done, note)
      ? texts.done[note as keyof typeof texts.done]
      : null;

  return (
    <>
      {/* Not a <nav>: the tabs stay the one navigation of a page. */}
      <ul className={styles.switch}>
        {(
          [
            ["/inbox", texts.received],
            ["/sent", texts.sent],
          ] as const
        ).map(([href, label]) => (
          <li key={href}>
            <Link href={href} aria-current={href === current ? "page" : undefined}>
              {label}
            </Link>
          </li>
        ))}
      </ul>
      {done && <Notice>{done}</Notice>}
    </>
  );
}

type Card = {
  id: string;
  name: string;
  person: string;
  status: "waiting" | "accepted" | "declined";
  createdAt: Date;
  /** In the inbox. */
  itemCount?: number;
  /** In the sent lists, for the progress. */
  total?: number;
  finished: boolean;
  done: number;
  unavailable: number;
};

/** Received or sent lists, each a link to its page. */
export async function SentCards({
  side,
  lists,
}: Readonly<{ side: "/inbox/list" | "/sent"; lists: Card[] }>) {
  const locale = await getLocale();
  const { sending: texts, lists: listTexts, shopping } = await getMessages();

  return (
    <ul className={rows.list}>
      {lists.map(
        ({ id, name, person, status, createdAt, itemCount, total, finished, done, unavailable }) => (
          <li key={id}>
            <Link href={`${side}/${id}`} className={`${rows.row} ${cards.card}`}>
              <span className={rows.name}>
                <bdi>{name}</bdi>
              </span>
              <span className={cards.wrap}>
                {side === "/sent" ? texts.to : texts.from} <bdi>{person}</bdi>
              </span>
              <span className={form.hint}>
                {itemCount !== undefined && (
                  <>
                    {formatCount(locale, itemCount, listTexts.itemCount)}
                    {" · "}
                  </>
                )}
                <bdi>{formatDate(locale, createdAt)}</bdi>
              </span>
              <span className={styles.status}>
                {finished ? shopping.finished : texts.status[status]}
              </span>
              {status === "accepted" && (
                <span>
                  {shopping.progress
                    .replace("#", formatNumber(locale, done))
                    .replace("%", formatNumber(locale, itemCount ?? total ?? 0))}
                  {unavailable > 0 && (
                    <>
                      {" · "}
                      {formatCount(locale, unavailable, shopping.unavailableCount)}
                    </>
                  )}
                </span>
              )}
            </Link>
          </li>
        ),
      )}
    </ul>
  );
}
