import type { Metadata } from "next";

import { requireUser } from "@/auth/session";
import { EmptyState } from "@/components/empty-state";
import { LiveView } from "@/components/live";
import { InboxIcon } from "@/components/icons";
import { PageHeader } from "@/components/page-header";
import { PageOwner } from "@/components/page-owner";
import { SentCards, SentHeader } from "@/components/sent-overview";
import { getMessages } from "@/i18n/server";
import { listSent, pastSent, viewStamp } from "@/sending/sent";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getMessages()).sending.sentTitle };
}

export default async function SentListsPage({
  searchParams,
}: Readonly<{ searchParams: Promise<{ note?: string | string[] }> }>) {
  const user = await requireUser("/sent");
  const { inbox, sending: texts } = await getMessages();
  // Read first, so that a change made meanwhile is noticed later.
  const stamp = await viewStamp(user.id, "sent");
  const lists = await listSent(user.id, pastSent);

  return (
    <>
      <PageOwner userId={user.id} />
      <PageHeader back="/profile">{inbox.title}</PageHeader>
      <LiveView view="sent" stamp={stamp} />
      <SentHeader current="/sent" note={(await searchParams).note} />
      {lists.length === 0 ? (
        <EmptyState
          icon={<InboxIcon />}
          title={texts.sentEmptyTitle}
          text={texts.sentEmptyText}
        />
      ) : (
        <SentCards side="/sent" lists={lists} />
      )}
    </>
  );
}
