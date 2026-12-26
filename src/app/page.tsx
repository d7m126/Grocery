import { randomUUID } from "node:crypto";

import { requireUser } from "@/auth/session";
import { EmptyState } from "@/components/empty-state";
import { ListsIcon } from "@/components/icons";
import { ListCards } from "@/components/list-cards";
import { PageOwner } from "@/components/page-owner";
import { getMessages } from "@/i18n/server";
import { listLists } from "@/lists/lists";

import { NewListForm } from "./new-list-form";

// No title here: the home page uses the app name from the layout.
export default async function ListsPage() {
  const user = await requireUser("/");
  const { lists: texts } = await getMessages();
  const lists = await listLists(user.id);

  return (
    <>
      <PageOwner userId={user.id} />
      <h1>{texts.title}</h1>
      <NewListForm newKey={randomUUID()} />
      {lists.length === 0 ? (
        <EmptyState icon={<ListsIcon />} title={texts.emptyTitle} text={texts.emptyText} />
      ) : (
        <ListCards path="/lists" lists={lists} />
      )}
    </>
  );
}
