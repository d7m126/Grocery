import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import { cache } from "react";

import NotFound from "@/app/not-found";
import { requireUser } from "@/auth/session";
import { PageOwner } from "@/components/page-owner";
import { getLocale, getMessages } from "@/i18n/server";
import { formatAmount, formatNumber } from "@/lists/format";
import { getHouseholdList, isId } from "@/lists/lists";

import { HouseholdList } from "./household-list";

type Props = { params: Promise<{ id: string }> };

const load = cache(async (id: string) => {
  const user = await requireUser(isId(id) ? `/household/lists/${id}` : "/household");
  // The user's id also when there is no list, for PageOwner.
  return { userId: user.id, list: await getHouseholdList(user.id, id) };
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { list } = await load((await params).id);
  return { title: list ? list.name : (await getMessages()).notFound.title };
}

export default async function HouseholdListPage({ params }: Props) {
  const { userId, list } = await load((await params).id);
  // Not notFound(), for the same reason as on a list page.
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

  return (
    <>
      <PageOwner userId={userId} />
      <HouseholdList
        listId={list.id}
        householdId={list.householdId}
        name={list.name}
        newKey={randomUUID()}
        version={list.version}
        stamp={list.stamp}
        items={list.items.map(({ id, name, quantity, unit, note, mark }) => ({
          id,
          name,
          note,
          mark,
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
