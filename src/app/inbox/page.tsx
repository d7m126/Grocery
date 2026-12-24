import type { Metadata } from "next";

import { requireUser } from "@/auth/session";
import { EmptyState } from "@/components/empty-state";
import { InboxIcon } from "@/components/icons";
import { getMessages } from "@/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getMessages()).inbox.title };
}

export default async function InboxPage() {
  await requireUser("/inbox");
  const { inbox } = await getMessages();

  return (
    <>
      <h1>{inbox.title}</h1>
      <EmptyState
        icon={<InboxIcon />}
        title={inbox.emptyTitle}
        text={inbox.emptyText}
      />
    </>
  );
}
