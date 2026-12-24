import { randomUUID } from "node:crypto";
import Link from "next/link";

import rows from "@/app/contacts/page.module.css";
import styles from "@/app/lists/lists.module.css";
import form from "@/app/sign-in/sign-in-form.module.css";
import { requireUser } from "@/auth/session";
import { EmptyState } from "@/components/empty-state";
import { ListsIcon } from "@/components/icons";
import { getLocale, getMessages } from "@/i18n/server";
import { formatCount } from "@/lists/format";
import { listLists } from "@/lists/lists";

import { NewListForm } from "./new-list-form";

// No title here: the home page uses the app name from the layout.
export default async function ListsPage() {
  const user = await requireUser("/");
  const locale = await getLocale();
  const { lists: texts } = await getMessages();
  const lists = await listLists(user.id);

  return (
    <>
      <h1>{texts.title}</h1>
      <NewListForm newKey={randomUUID()} />
      {lists.length === 0 ? (
        <EmptyState icon={<ListsIcon />} title={texts.emptyTitle} text={texts.emptyText} />
      ) : (
        <ul className={rows.list}>
          {lists.map(({ id, name, itemCount }) => (
            <li key={id}>
              <Link href={`/lists/${id}`} className={`${rows.row} ${styles.card}`}>
                <span className={rows.name}>
                  <bdi>{name}</bdi>
                </span>
                <span className={form.hint}>
                  {formatCount(locale, itemCount, texts.itemCount)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
