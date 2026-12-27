import { randomUUID } from "node:crypto";
import type { Metadata } from "next";

import styles from "@/app/sign-in/sign-in-form.module.css";
import { NewListForm } from "@/app/new-list-form";
import { formatContact } from "@/auth/phone";
import { requireUser } from "@/auth/session";
import { EmptyState } from "@/components/empty-state";
import { HouseholdIcon } from "@/components/icons";
import { ListCards } from "@/components/list-cards";
import { LiveStamp } from "@/components/live";
import { PageOwner } from "@/components/page-owner";
import { householdOverview } from "@/household/household";
import { getMessages } from "@/i18n/server";

import { HouseholdView } from "./household-view";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getMessages()).household.title };
}

export default async function HouseholdPage() {
  const user = await requireUser("/household");
  const { household: texts } = await getMessages();
  const { household, invitations, stamp } = await householdOverview(user.id);

  return (
    <>
      <PageOwner userId={user.id} />
      <h1>{texts.title}</h1>
      <LiveStamp url="/api/household" stamp={stamp} />
      <HouseholdView
        newKey={randomUUID()}
        invitations={invitations}
        household={
          household && {
            ...household,
            contacts: household.contacts.map((person) => ({
              id: person.id,
              name: person.name,
              phone: formatContact(person),
            })),
          }
        }
        empty={
          <EmptyState icon={<HouseholdIcon />} title={texts.emptyTitle} text={texts.emptyText} />
        }
        lists={
          household && (
            <>
              <NewListForm key={household.id} newKey={randomUUID()} household={household.id} />
              {household.lists.length === 0 ? (
                <p className={styles.hint}>{texts.noLists}</p>
              ) : (
                <ListCards path="/household/lists" lists={household.lists} />
              )}
            </>
          )
        }
      />
    </>
  );
}
