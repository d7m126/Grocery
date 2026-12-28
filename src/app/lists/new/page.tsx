import { randomUUID } from "node:crypto";
import type { Metadata } from "next";

import { requireUser } from "@/auth/session";
import { PageHeader } from "@/components/page-header";
import { PageOwner } from "@/components/page-owner";
import { householdSummary } from "@/household/household";
import { getMessages } from "@/i18n/server";

import { NewListForm } from "./new-list-form";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getMessages()).lists.newList };
}

export default async function NewListPage() {
  const user = await requireUser("/lists/new");
  const { lists: texts } = await getMessages();
  const household = await householdSummary(user.id);

  return (
    <>
      <PageOwner userId={user.id} />
      <PageHeader>{texts.newList}</PageHeader>
      <NewListForm
        newKey={randomUUID()}
        household={household && { id: household.id, name: household.name }}
      />
    </>
  );
}
