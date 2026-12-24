import type { Metadata } from "next";

import { requireUser } from "@/auth/session";
import { EmptyState } from "@/components/empty-state";
import { HouseholdIcon } from "@/components/icons";
import { getMessages } from "@/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getMessages()).household.title };
}

export default async function HouseholdPage() {
  await requireUser("/household");
  const { household } = await getMessages();

  return (
    <>
      <h1>{household.title}</h1>
      <EmptyState
        icon={<HouseholdIcon />}
        title={household.emptyTitle}
        text={household.emptyText}
      />
    </>
  );
}
