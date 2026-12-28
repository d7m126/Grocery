import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import { cache } from "react";

import NotFound from "@/app/not-found";
import { requireUser } from "@/auth/session";
import { PageOwner } from "@/components/page-owner";
import { getLocale, getMessages } from "@/i18n/server";
import { formatAmount, formatNumber } from "@/lists/format";
import { getList, isId } from "@/lists/lists";

import { ListView } from "./list-view";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ sheet?: string | string[] }>;
};

const loadList = cache(async (id: string) => {
  const user = await requireUser(isId(id) ? `/lists/${id}` : "/");
  // The user's id also when there is no list, for PageOwner.
  return { userId: user.id, list: await getList(user.id, id) };
});

export async function generateMetadata({ params }: Pick<Props, "params">): Promise<Metadata> {
  const { list } = await loadList((await params).id);
  return { title: list ? list.name : (await getMessages()).notFound.title };
}

export default async function ListPage({ params, searchParams }: Props) {
  const { userId, list } = await loadList((await params).id);
  // Not notFound(): that leaves the page blank without JavaScript. So the
  // status is 200, and every list that cannot be shown looks the same.
  if (!list) {
    return (
      <>
        <PageOwner userId={userId} />
        <NotFound />
      </>
    );
  }
  const locale = await getLocale();
  const { lists: texts } = await getMessages();
  const { sheet } = await searchParams;

  return (
    <>
      <PageOwner userId={userId} />
      <ListView
        listId={list.id}
        name={list.name}
        newKey={randomUUID()}
        asked={typeof sheet === "string" ? sheet : undefined}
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
