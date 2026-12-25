import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "next/link";
import { cache } from "react";

import styles from "@/app/lists/lists.module.css";
import NotFound from "@/app/not-found";
import form from "@/app/sign-in/sign-in-form.module.css";
import { requireUser } from "@/auth/session";
import { getLocale, getMessages } from "@/i18n/server";
import { formatAmount, formatNumber } from "@/lists/format";
import { getList, isId } from "@/lists/lists";

import { ListView } from "./list-view";

type Props = { params: Promise<{ id: string }> };

const loadList = cache(async (id: string) => {
  const user = await requireUser(isId(id) ? `/lists/${id}` : "/");
  return getList(user.id, id);
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const list = await loadList((await params).id);
  return { title: list ? list.name : (await getMessages()).notFound.title };
}

export default async function ListPage({ params }: Props) {
  const list = await loadList((await params).id);
  // Not notFound(): that leaves the page blank without JavaScript. So the
  // status is 200, and every list that cannot be shown looks the same.
  if (!list) return <NotFound />;
  const locale = await getLocale();
  const { lists: texts } = await getMessages();

  return (
    <>
      <Link href="/" className={styles.back}>
        {texts.back}
      </Link>
      <h1 className={styles.title}>
        <bdi>{list.name}</bdi>
      </h1>
      {list.items.length > 0 && (
        <Link href={`/lists/${list.id}/send`} className={`${form.secondary} ${styles.send}`}>
          {texts.send}
        </Link>
      )}
      <ListView
        listId={list.id}
        name={list.name}
        newKey={randomUUID()}
        items={list.items.map(({ id, name, quantity, unit, note }) => ({
          id,
          name,
          note,
          amount: formatAmount(locale, { quantity, unit }, texts.units),
          // In the reader's digits; the form accepts them back.
          values: {
            name,
            quantity: quantity === null ? "" : formatNumber(locale, Number(quantity), false),
            unit: unit ?? "",
            note: note ?? "",
          },
        }))}
      />
    </>
  );
}
