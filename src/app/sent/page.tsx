import type { Metadata } from "next";

import { requireUser } from "@/auth/session";
import { EmptyState } from "@/components/empty-state";
import { InboxIcon } from "@/components/icons";
import { SentCards, SentHeader } from "@/components/sent-overview";
import { getMessages } from "@/i18n/server";
import { listSent } from "@/sending/sent";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getMessages()).sending.sentTitle };
}

export default async function SentListsPage({
  searchParams,
}: Readonly<{ searchParams: Promise<{ note?: string | string[] }> }>) {
  const user = await requireUser("/sent");
  const { sending: texts } = await getMessages();
  const lists = await listSent(user.id);

  return (
    <>
      <h1>{texts.sentTitle}</h1>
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
