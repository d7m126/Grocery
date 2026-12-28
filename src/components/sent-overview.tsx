import Link from "next/link";

import card from "@/app/profile/page.module.css";
import { getLocale, getMessages } from "@/i18n/server";
import { formatDate } from "@/lists/format";

import { Notice } from "./notice";
import styles from "./sent.module.css";

/** What an action left to say on the page that it led to. */
export async function ActionNote({ note }: Readonly<{ note: string | string[] | undefined }>) {
  const { sending: texts } = await getMessages();
  return typeof note === "string" && Object.hasOwn(texts.done, note) ? (
    <Notice>{texts.done[note as keyof typeof texts.done]}</Notice>
  ) : null;
}

/** The switch between the two views of History, and what an action left to say. */
export async function SentHeader({
  current,
  note,
}: Readonly<{ current: "/inbox" | "/sent"; note: string | string[] | undefined }>) {
  const { sending: texts } = await getMessages();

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
      <ActionNote note={note} />
    </>
  );
}

type Card = {
  id: string;
  name: string;
  person: string;
  status: "waiting" | "accepted" | "declined";
  createdAt: Date;
};

/** The finished and declined lists of History, each a link to its page. */
export async function SentCards({
  side,
  lists,
}: Readonly<{ side: "/inbox/list" | "/sent"; lists: Card[] }>) {
  const locale = await getLocale();
  const { sending: texts, shopping } = await getMessages();
  const newest = [...lists].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

  return (
    <ul className={styles.cards}>
      {newest.map(({ id, name, person, status, createdAt }) => (
        <li key={id}>
          {/* With large text the tag goes under the name. */}
          <Link href={`${side}/${id}`} className={`${card.row} ${card.person}`}>
            <span className={card.texts}>
              <span className={card.name}>
                <bdi>{name}</bdi>
              </span>
              <span className={card.detail}>
                {side === "/sent" ? texts.to : texts.from} <bdi>{person}</bdi>
                {" · "}
                <bdi>{formatDate(locale, createdAt)}</bdi>
              </span>
            </span>
            {status === "declined" ? (
              <span className={`${styles.tag} ${styles.declined}`}>{texts.status.declined}</span>
            ) : (
              <span className={styles.tag}>{shopping.finished}</span>
            )}
          </Link>
        </li>
      ))}
    </ul>
  );
}
