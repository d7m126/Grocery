// Grocery lists and their items, a user's own and a household's. The functions
// trust the user ID they are given, so callers pass the signed-in user from
// requireUser. A list that is not the user's, or not of their household, is
// treated exactly like one that does not exist.
import { createHash, randomUUID } from "node:crypto";

import type { ItemMark } from "@/generated/prisma/enums";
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
 * Holds off every other change to this household, its members, invitations and
 * lists until the transaction ends. Taken after the locks of contact changes
 * and of the user's own lists.
 */
export const lockHousehold = (tx: Tx, householdId: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(5, hashtext(${householdId.toLowerCase()}))`;

/** Whose lists: a user's own, or those of a household they are a member of. */
export type Shelf = string | { userId: string; householdId: string };

const userOf = (shelf: Shelf) => (typeof shelf === "string" ? shelf : shelf.userId);

const listsOf = (shelf: Shelf) =>
  typeof shelf === "string" ? { ownerId: shelf } : { householdId: shelf.householdId.toLowerCase() };

/**
 * Runs `work` while no other change to these lists can run, so that checks and
 * limits hold under parallel requests. Everything that changes lists goes
 * through here. For a household, `gone` is the answer to someone who is not a
 * member by then.
 */
function locked<T, G>(shelf: Shelf, gone: G, work: (tx: Tx) => Promise<T>): Promise<T | G> {
  return getPrisma().$transaction(
    async (tx) => {
      if (typeof shelf === "string") await lockLists(tx, shelf);
      else {
        if (!isId(shelf.householdId)) return gone;
        await lockHousehold(tx, shelf.householdId);
        const member = await tx.householdMember.findFirst({
          where: { userId: shelf.userId, householdId: shelf.householdId },
          select: { userId: true },
        });
        if (!member) return gone;
      }
      return work(tx);
    },
    // Requests queue for the lock, so allow more than the default 2 seconds.
    { maxWait: 10_000, timeout: 10_000 },
  );
}

// IDs come from forms and addresses; anything else would make the query fail.
export const isId = (id: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);

/** The list, if it is one of these. */
const owned = (tx: Tx, shelf: Shelf, listId: string) =>
  tx.groceryList.findFirst({ where: { id: listId, ...listsOf(shelf) }, select: { id: true } });

/** Marks a list as changed, which moves it to the top. */
const touch = (tx: Tx, listId: string) =>
  tx.groceryList.update({ where: { id: listId }, data: { updatedAt: new Date() } });

/**
 * The lists, most recently changed first. The caller has checked that the user
 * is in the household.
 */
export async function listLists(shelf: Shelf) {
  const lists = await getPrisma().groceryList.findMany({
    where: listsOf(shelf),
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    select: { id: true, name: true, _count: { select: { items: true } } },
  });
  return lists.map(({ id, name, _count }) => ({ id, name, itemCount: _count.items }));
}

/**
 * The lists of the household that the user is in, most recently changed first,
 * with how many of their items are marked.
 */
export async function listHouseholdLists(userId: string) {
  const lists = await getPrisma().groceryList.findMany({
    where: { household: { members: { some: { userId } } } },
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    select: {
      id: true,
      name: true,
      _count: { select: { items: true } },
      items: { where: { mark: { not: null } }, select: { id: true } },
    },
  });
  return lists.map(({ id, name, _count, items }) => ({
    id,
    name,
    itemCount: _count.items,
    done: items.length,
  }));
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

/**
 * A list of the household that this user is in, with its items, marks and a
 * stamp that changes with everything but the marks, or null.
 */
export async function getHouseholdList(userId: string, listId: string) {
  if (!isId(listId)) return null;
  const list = await getPrisma().groceryList.findFirst({
    where: { id: listId, household: { members: { some: { userId } } } },
    select: {
      id: true,
      householdId: true,
      name: true,
      version: true,
      items: {
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { id: true, name: true, quantity: true, unit: true, note: true, mark: true },
      },
    },
  });
  if (!list) return null;
  const items = list.items.map((item) => ({ ...item, quantity: item.quantity?.toString() ?? null }));
  const stamp = createHash("sha256")
    .update(JSON.stringify([list.name, items.map((item) => ({ ...item, mark: null }))]))
    .digest("base64url");
  return { ...list, householdId: list.householdId!, items, stamp };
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
  shelf: Shelf,
  key: string,
  name: string,
): Promise<{ id: string } | { error: "listLimit" | "householdGone" }> {
  const where = listsOf(shelf);
  const scope = typeof shelf === "string" ? [shelf] : [shelf.userId, shelf.householdId.toLowerCase()];
  return locked(shelf, { error: "householdGone" as const }, async (tx) => {
    const keyed = keyedId(key, ...scope);
    const found = keyed ? await tx.groceryList.findUnique({ where: { id: keyed } }) : null;
    const theirs =
      typeof shelf === "string"
        ? found?.ownerId === shelf
        : found?.householdId === shelf.householdId.toLowerCase();
    if (found && theirs && found.name === name) return { id: found.id };
    if ((await tx.groceryList.count({ where })) >= MAX_LISTS) {
      return { error: "listLimit" as const };
    }
    const id = keyed && !found ? keyed : randomUUID();
    await tx.groceryList.create({ data: { id, ...where, name } });
    return { id };
  });
}

export async function renameList(
  shelf: Shelf,
  listId: string,
  name: string,
): Promise<"renamed" | "listGone"> {
  if (!isId(listId)) return "listGone";
  return locked(shelf, "listGone" as const, async (tx) => {
    const { count } = await tx.groceryList.updateMany({
      where: { id: listId, ...listsOf(shelf) },
      data: { name, updatedAt: new Date() },
    });
    return count ? "renamed" : "listGone";
  });
}

/** Its items go with it. */
export async function deleteList(shelf: Shelf, listId: string): Promise<"deleted" | "listGone"> {
  if (!isId(listId)) return "listGone";
  return locked(shelf, "listGone" as const, async (tx) => {
    const { count } = await tx.groceryList.deleteMany({
      where: { id: listId, ...listsOf(shelf) },
    });
    return count ? "deleted" : "listGone";
  });
}

export async function addItem(
  shelf: Shelf,
  listId: string,
  key: string,
  item: Item,
): Promise<"added" | "listGone" | "itemLimit"> {
  if (!isId(listId)) return "listGone";
  return locked(shelf, "listGone" as const, async (tx) => {
    if (!(await owned(tx, shelf, listId))) return "listGone";

    const keyed = keyedId(key, userOf(shelf), listId.toLowerCase());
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
  shelf: Shelf,
  listId: string,
  itemId: string,
  item: Item,
): Promise<"saved" | "listGone" | "itemGone"> {
  if (!isId(listId)) return "listGone";
  return locked(shelf, "listGone" as const, async (tx) => {
    if (!(await owned(tx, shelf, listId))) return "listGone";
    if (!isId(itemId)) return "itemGone";
    const { count } = await tx.listItem.updateMany({ where: { id: itemId, listId }, data: item });
    if (!count) return "itemGone";
    await touch(tx, listId);
    return "saved";
  });
}

export async function removeItem(
  shelf: Shelf,
  listId: string,
  itemId: string,
): Promise<"removed" | "listGone" | "itemGone"> {
  if (!isId(listId)) return "listGone";
  return locked(shelf, "listGone" as const, async (tx) => {
    if (!(await owned(tx, shelf, listId))) return "listGone";
    if (!isId(itemId)) return "itemGone";
    const { count } = await tx.listItem.deleteMany({ where: { id: itemId, listId } });
    if (!count) return "itemGone";
    await touch(tx, listId);
    return "removed";
  });
}

/**
 * Marks one item of a household list, or unmarks it with null. As with a sent
 * list, a tap that arrives after a later one from the same page changes nothing.
 */
export async function markHouseholdItem(
  shelf: Exclude<Shelf, string>,
  listId: string,
  itemId: string,
  mark: ItemMark | null,
  order?: { client: string; seq: number },
): Promise<{ version: number } | "gone" | "itemGone"> {
  if (!isId(listId)) return "gone";
  return locked(shelf, "gone" as const, async (tx) => {
    if (!(await owned(tx, shelf, listId))) return "gone";
    if (!isId(itemId)) return "itemGone";
    const item = { id: itemId, listId };
    const marked = await tx.listItem.updateMany({
      where: {
        ...item,
        ...(order && {
          OR: [
            { markClient: null },
            { markClient: { not: order.client } },
            { markSeq: { lt: order.seq } },
          ],
        }),
      },
      data: { mark, markClient: order?.client ?? null, markSeq: order?.seq ?? null },
    });
    // Nothing changed: a late tap, or no such item.
    if (!marked.count && !(await tx.listItem.findFirst({ where: item, select: { id: true } }))) {
      return "itemGone";
    }
    return tx.groceryList.update({
      where: { id: listId },
      data: { version: { increment: 1 }, updatedAt: new Date() },
      select: { version: true },
    });
  });
}

/**
 * Removes the items that the member saw as bought, of those the ones that still
 * are.
 */
export async function clearBought(
  shelf: Exclude<Shelf, string>,
  listId: string,
  seen: string[],
): Promise<"cleared" | "listGone"> {
  if (!isId(listId)) return "listGone";
  return locked(shelf, "listGone" as const, async (tx) => {
    if (!(await owned(tx, shelf, listId))) return "listGone";
    const { count } = await tx.listItem.deleteMany({
      where: { listId, mark: "bought", id: { in: seen.filter(isId).slice(0, MAX_ITEMS) } },
    });
    if (count) await touch(tx, listId);
    return "cleared";
  });
}
