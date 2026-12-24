import { EmptyState } from "@/components/empty-state";
import { ListsIcon } from "@/components/icons";
import { getMessages } from "@/i18n/server";

// No title here: the home page uses the app name from the layout.
export default async function ListsPage() {
  const { lists } = await getMessages();

  return (
    <>
      <h1>{lists.title}</h1>
      <EmptyState
        icon={<ListsIcon />}
        title={lists.emptyTitle}
        text={lists.emptyText}
      />
    </>
  );
}
