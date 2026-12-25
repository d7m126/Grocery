// Grocery lists and their items. The functions trust `userId`, so callers pass
// the signed-in user from requireUser. A list of someone else is treated
// exactly like one that does not exist.
import { createHash, randomUUID } from "node:crypto";

import type { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/lib/prisma";

import { asUuid, type Item } from "./item";

export const MAX_LISTS = 100;
export const MAX_ITEMS = 200;

type Tx = Prisma.TransactionClient;

/** Holds off every other change to this user's lists until the transaction ends. */
export const lockLists = (tx: Tx, userId: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(4, hashtext(${userId}))`;

/**
 * Runs `work` while no other change to this user's lists can run, so that
 * checks and limits hold under parallel requests. Everything that changes
 * lists goes through here.
 */
function locked<T>(userId: string, work: (tx: Tx) => Promise<T>): Promise<T> {
  return getPrisma().$transaction(
    async (tx) => {
      await lockLists(tx, userId);
      return work(tx);
    },
    // Requests queue for the lock, so allow more than the default 2 seconds.
    { maxWait: 10_000, timeout: 10_000 },
  );
}

// IDs come from forms and addresses; anything else would make the query fail.
export const isId = (id: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);

/** The list, if it belongs to this user. */
const owned = (tx: Tx, userId: string, listId: string) =>
  tx.groceryList.findFirst({ where: { id: listId, ownerId: userId }, select: { id: true } });

/** Marks a list as changed, which moves it to the top. */
const touch = (tx: Tx, listId: string) =>
  tx.groceryList.update({ where: { id: listId }, data: { updatedAt: new Date() } });

/** The user's lists, most recently changed first. */
export async function listLists(userId: string) {
  const lists = await getPrisma().groceryList.findMany({
    where: { ownerId: userId },
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    select: { id: true, name: true, _count: { select: { items: true } } },
  });
  return lists.map(({ id, name, _count }) => ({ id, name, itemCount: _count.items }));
}

/** A list with its items in the order they were added, or null. */
export async function getList(userId: string, listId: string) {
  if (!isId(listId)) return null;
  const list = await getPrisma().groceryList.findFirst({
    where: { id: listId, ownerId: userId },
    select: {
      id: true,
      name: true,
      items: {
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { id: true, name: true, quantity: true, unit: true, note: true },
      },
    },
  });
  if (!list) return null;
  return {
    ...list,
    items: list.items.map((item) => ({ ...item, quantity: item.quantity?.toString() ?? null })),
  };
}

// `key` is an ID that the form was given when it was shown. Sending the same
// form twice, as with a double tap, then finds what the first one made. It only
// counts if everything matches; otherwise something new is made.

/**
 * The ID of the row that a form key makes. A key is only ever looked up within
 * `scope`, so sending someone else's ID as a key shows nothing about it.
 */
export const keyedId = (key: string, ...scope: string[]) =>
  isId(key)
    ? asUuid(createHash("sha256").update([...scope, key].join("/")).digest("hex"))
    : null;

export async function createList(
  userId: string,
  key: string,
  name: string,
): Promise<{ id: string } | { error: "listLimit" }> {
  return locked(userId, async (tx) => {
    const keyed = keyedId(key, userId);
    const found = keyed ? await tx.groceryList.findUnique({ where: { id: keyed } }) : null;
    if (found?.ownerId === userId && found.name === name) return { id: found.id };
    if ((await tx.groceryList.count({ where: { ownerId: userId } })) >= MAX_LISTS) {
      return { error: "listLimit" as const };
    }
    const id = keyed && !found ? keyed : randomUUID();
    await tx.groceryList.create({ data: { id, ownerId: userId, name } });
    return { id };
  });
}

export async function renameList(
  userId: string,
  listId: string,
  name: string,
): Promise<"renamed" | "listGone"> {
  if (!isId(listId)) return "listGone";
  return locked(userId, async (tx) => {
    const { count } = await tx.groceryList.updateMany({
      where: { id: listId, ownerId: userId },
      data: { name, updatedAt: new Date() },
    });
    return count ? "renamed" : "listGone";
  });
}

/** Its items go with it. */
export async function deleteList(userId: string, listId: string): Promise<"deleted" | "listGone"> {
  if (!isId(listId)) return "listGone";
  return locked(userId, async (tx) => {
    const { count } = await tx.groceryList.deleteMany({ where: { id: listId, ownerId: userId } });
    return count ? "deleted" : "listGone";
  });
}

export async function addItem(
  userId: string,
  listId: string,
  key: string,
  item: Item,
): Promise<"added" | "listGone" | "itemLimit"> {
  if (!isId(listId)) return "listGone";
  return locked(userId, async (tx) => {
    if (!(await owned(tx, userId, listId))) return "listGone";

    const keyed = keyedId(key, userId, listId.toLowerCase());
    const found = keyed ? await tx.listItem.findUnique({ where: { id: keyed } }) : null;
    if (
      found &&
      found.listId === listId.toLowerCase() &&
      found.name === item.name &&
      (found.quantity?.toString() ?? null) === item.quantity &&
      found.unit === item.unit &&
      found.note === item.note
    ) {
      return "added";
    }
    if ((await tx.listItem.count({ where: { listId } })) >= MAX_ITEMS) return "itemLimit";

    const id = keyed && !found ? keyed : randomUUID();
    await tx.listItem.create({ data: { ...item, id, listId } });
    await touch(tx, listId);
    return "added";
  });
}

export async function updateItem(
  userId: string,
  listId: string,
  itemId: string,
  item: Item,
): Promise<"saved" | "listGone" | "itemGone"> {
  if (!isId(listId)) return "listGone";
  return locked(userId, async (tx) => {
    if (!(await owned(tx, userId, listId))) return "listGone";
    if (!isId(itemId)) return "itemGone";
    const { count } = await tx.listItem.updateMany({ where: { id: itemId, listId }, data: item });
    if (!count) return "itemGone";
    await touch(tx, listId);
    return "saved";
  });
}

export async function removeItem(
  userId: string,
  listId: string,
  itemId: string,
): Promise<"removed" | "listGone" | "itemGone"> {
  if (!isId(listId)) return "listGone";
  return locked(userId, async (tx) => {
    if (!(await owned(tx, userId, listId))) return "listGone";
    if (!isId(itemId)) return "itemGone";
    const { count } = await tx.listItem.deleteMany({ where: { id: itemId, listId } });
    if (!count) return "itemGone";
    await touch(tx, listId);
    return "removed";
  });
}
