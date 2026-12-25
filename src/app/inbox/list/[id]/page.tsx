import type { Metadata } from "next";
import { cache } from "react";

import NotFound from "@/app/not-found";
import { requireUser } from "@/auth/session";
import { SentPage } from "@/components/sent-page";
import { getMessages } from "@/i18n/server";
import { isId } from "@/lists/lists";
import { getSentList } from "@/sending/sent";

type Props = { params: Promise<{ id: string }> };

const load = cache(async (id: string) => {
  const user = await requireUser(isId(id) ? `/inbox/list/${id}` : "/inbox");
  return getSentList(user.id, id, "inbox");
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const list = await load((await params).id);
  return { title: list ? list.name : (await getMessages()).notFound.title };
}

export default async function ReceivedListPage({ params }: Props) {
  const list = await load((await params).id);
  // Not notFound(), for the same reason as on a list page.
  return list ? <SentPage side="inbox" list={list} /> : <NotFound />;
}
