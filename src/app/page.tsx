import Link from "next/link";

import form from "@/app/sign-in/sign-in-form.module.css";
import { requireUser } from "@/auth/session";
import big from "@/components/buttons.module.css";
import { EmptyState } from "@/components/empty-state";
import { ContactsIcon, ListsIcon, PlusIcon } from "@/components/icons";
import { ListCards } from "@/components/list-cards";
import { PageHeader } from "@/components/page-header";
import { PageOwner } from "@/components/page-owner";
import { getMessages } from "@/i18n/server";
import { listLists } from "@/lists/lists";

// No title here: the home page uses the app name from the layout.
export default async function ListsPage() {
  const user = await requireUser("/");
  const { lists: texts, contacts } = await getMessages();
  const lists = await listLists(user.id);

  return (
    <>
      <PageOwner userId={user.id} />
      <PageHeader>{texts.title}</PageHeader>
      {lists.length === 0 ? (
        <EmptyState icon={<ListsIcon />} title={texts.emptyTitle} text={texts.emptyText}>
          <Link href="/lists/new" className={`${form.primary} ${big.big}`}>
            <PlusIcon />
            {texts.makeList}
          </Link>
          <Link href="/contacts" className={`${form.secondary} ${big.big}`}>
            <ContactsIcon />
            {contacts.add}
          </Link>
        </EmptyState>
      ) : (
        <ListCards path="/lists" lists={lists} />
      )}
    </>
  );
}
