import Link from "next/link";

import rows from "@/app/contacts/page.module.css";
import styles from "@/app/lists/lists.module.css";
import form from "@/app/sign-in/sign-in-form.module.css";
import { getLocale, getMessages } from "@/i18n/server";
import { formatCount } from "@/lists/format";

/** Lists, each a link to its page under `path`. */
export async function ListCards({
  path,
  lists,
}: Readonly<{
  path: "/lists" | "/household/lists";
  lists: { id: string; name: string; itemCount: number }[];
}>) {
  const locale = await getLocale();
  const { lists: texts } = await getMessages();

  return (
    <ul className={rows.list}>
      {lists.map(({ id, name, itemCount }) => (
        <li key={id}>
          <Link href={`${path}/${id}`} className={`${rows.row} ${styles.card}`}>
            <span className={rows.name}>
              <bdi>{name}</bdi>
            </span>
            <span className={form.hint}>{formatCount(locale, itemCount, texts.itemCount)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
