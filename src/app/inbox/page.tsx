import type { Metadata } from "next";

import { requireUser } from "@/auth/session";
import { EmptyState } from "@/components/empty-state";
import { InboxIcon } from "@/components/icons";
import { SentCards, SentHeader } from "@/components/sent-overview";
import { getMessages } from "@/i18n/server";
import { listInbox } from "@/sending/sent";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getMessages()).inbox.title };
}

export default async function InboxPage({
  searchParams,
}: Readonly<{ searchParams: Promise<{ note?: string | string[] }> }>) {
  const user = await requireUser("/inbox");
  const { inbox } = await getMessages();
  const lists = await listInbox(user.id);

  return (
    <>
      <h1>{inbox.title}</h1>
      <SentHeader current="/inbox" note={(await searchParams).note} />
      {lists.length === 0 ? (
        <EmptyState icon={<InboxIcon />} title={inbox.emptyTitle} text={inbox.emptyText} />
      ) : (
        <SentCards side="/inbox/list" lists={lists} />
      )}
    </>
  );
}
