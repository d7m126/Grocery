import type { Item } from "@/lists/item";
import { getPrisma } from "@/lib/prisma";
import { createList, getList } from "@/lists/lists";

export const thing = (name = "Milk", more: Partial<Item> = {}): Item => ({
  name,
  quantity: null,
  unit: null,
  note: null,
  ...more,
});

export async function newList(userId: string, name = "Weekly") {
  const result = await createList(userId, crypto.randomUUID(), name);
  if ("error" in result) throw new Error(result.error);
  return result.id;
}

export const itemsOf = async (userId: string, listId: string) =>
  (await getList(userId, listId))!.items;

/** Written straight to the database, to get near the limits quickly. */
export const fillLists = (ownerId: string, count: number) =>
  getPrisma().groceryList.createMany({
    data: Array.from({ length: count }, () => ({ id: crypto.randomUUID(), ownerId, name: "Filler" })),
  });

export const fillItems = (listId: string, count: number) =>
  getPrisma().listItem.createMany({
    data: Array.from({ length: count }, () => ({ id: crypto.randomUUID(), listId, name: "Filler" })),
  });

export const listCount = (ownerId: string) => getPrisma().groceryList.count({ where: { ownerId } });
export const itemCount = (listId: string) => getPrisma().listItem.count({ where: { listId } });
