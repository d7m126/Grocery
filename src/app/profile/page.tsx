import type { Metadata } from "next";

import { EmptyState } from "@/components/empty-state";
import { ProfileIcon } from "@/components/icons";
import { getMessages } from "@/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getMessages()).profile.title };
}

export default async function ProfilePage() {
  const { profile } = await getMessages();

  return (
    <>
      <h1>{profile.title}</h1>
      <EmptyState
        icon={<ProfileIcon />}
        title={profile.emptyTitle}
        text={profile.emptyText}
      />
    </>
  );
}
