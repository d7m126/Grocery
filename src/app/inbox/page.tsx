import type { Metadata } from "next";

import { requireUser } from "@/auth/session";
import { EmptyState } from "@/components/empty-state";
import { LiveView } from "@/components/live";
import { InboxIcon } from "@/components/icons";
import { PageHeader } from "@/components/page-header";
import { PageOwner } from "@/components/page-owner";
import { SentCards, SentHeader } from "@/components/sent-overview";
import { getMessages } from "@/i18n/server";
import { listInbox, pastSent, viewStamp } from "@/sending/sent";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getMessages()).inbox.title };
}

export default async function InboxPage({
  searchParams,
}: Readonly<{ searchParams: Promise<{ note?: string | string[] }> }>) {
  const user = await requireUser("/inbox");
  const { inbox } = await getMessages();
  // Read first, so that a change made meanwhile is noticed later.
  const stamp = await viewStamp(user.id, "inbox");
  const lists = await listInbox(user.id, pastSent);

  return (
    <>
      <PageHeader back="/profile">{inbox.title}</PageHeader>
      <PageOwner userId={user.id} />
      <LiveView view="inbox" stamp={stamp} />
      <SentHeader current="/inbox" note={(await searchParams).note} />
      {lists.length === 0 ? (
        <EmptyState icon={<InboxIcon />} title={inbox.emptyTitle} text={inbox.emptyText} />
      ) : (
        <SentCards side="/inbox/list" lists={lists} />
      )}
    </>
  );
}
