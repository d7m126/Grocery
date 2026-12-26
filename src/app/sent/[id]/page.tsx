import type { Metadata } from "next";
import { cache } from "react";

import NotFound from "@/app/not-found";
import { requireUser } from "@/auth/session";
import { PageOwner } from "@/components/page-owner";
import { SentPage } from "@/components/sent-page";
import { getMessages } from "@/i18n/server";
import { isId } from "@/lists/lists";
import { getSentList } from "@/sending/sent";

type Props = { params: Promise<{ id: string }> };

const load = cache(async (id: string) => {
  const user = await requireUser(isId(id) ? `/sent/${id}` : "/inbox");
  // The user's id also when there is no list, for PageOwner.
  return { userId: user.id, list: await getSentList(user.id, id, "sent") };
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { list } = await load((await params).id);
  return { title: list ? list.name : (await getMessages()).notFound.title };
}

export default async function SentListPage({ params }: Props) {
  const { userId, list } = await load((await params).id);
  return (
    <>
      <PageOwner userId={userId} />
      {/* Not notFound(), for the same reason as on a list page. */}
      {list ? <SentPage side="sent" list={list} /> : <NotFound />}
    </>
  );
}
