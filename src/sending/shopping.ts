// Shopping a received list. As in ./sent, the functions trust the signed-in
// user they are given, and a list that this user cannot see is treated exactly
// like one that does not exist. Only the recipient changes anything.
//
// Every change first updates the list's row, which locks it until the
// transaction ends: a mark, finishing, reopening and removing happen one after
// the other.
import type { ItemMark } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/lib/prisma";
import { isId } from "@/lists/lists";

import { inInbox, inSent } from "./sent";

export type Mark = ItemMark;

/** Which open page sends the mark, and the number of the tap there. */
export type MarkOrder = { client: string; seq: number };

/** A mark refused because the list is finished says at which version of it. */
export type MarkResult = { version: number } | { finishedVersion: number } | "gone";

type Tx = Prisma.TransactionClient;

const transaction = <T>(work: (tx: Tx) => Promise<T>) =>
  // Quick taps queue for the list's row.
  getPrisma().$transaction(work, { maxWait: 10_000, timeout: 10_000 });

/** The list if it can be shopped, or if `finished`, reopened. */
const shoppable = (userId: string, id: string, finished = false) =>
  ({
    ...inInbox(userId),
    id,
    status: "accepted",
    finishedAt: finished ? { not: null } : null,
  }) satisfies Prisma.SentListWhereInput;

const findFinished = (tx: Tx, userId: string, id: string) =>
  tx.sentList.findFirst({ where: shoppable(userId, id, true), select: { version: true } });

/**
 * Marks one item, or unmarks it with null. A tap that arrives after a later one
 * from the same page changes nothing.
 */
export async function markItem(
  userId: string,
  listId: string,
  itemId: string,
  mark: Mark | null,
  order?: MarkOrder,
): Promise<MarkResult> {
  if (!isId(listId) || !isId(itemId)) return "gone";
  return transaction(async (tx) => {
    const { count } = await tx.sentList.updateMany({
      where: shoppable(userId, listId),
      data: { version: { increment: 1 } },
    });
    if (!count) {
      const finished = await findFinished(tx, userId, listId);
      return finished ? { finishedVersion: finished.version } : "gone";
    }

    const item = { id: itemId, sentListId: listId };
    const marked = await tx.sentItem.updateMany({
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
    // Nothing changed: a late tap, or not an item of this list.
    if (!marked.count && !(await tx.sentItem.findFirst({ where: item, select: { id: true } }))) {
      return "gone";
    }
    return tx.sentList.findUniqueOrThrow({ where: { id: listId }, select: { version: true } });
  });
}

/** Thrown to undo finishing. */
class MoreUnmarked extends Error {}

/**
 * Finishes the list. `unmarked` is how many unmarked items the user agreed to
 * leave: with more than that, nothing happens.
 */
export async function finishList(
  userId: string,
  id: string,
  unmarked: number,
): Promise<"finished" | "unmarked" | "gone"> {
  if (!isId(id)) return "gone";
  try {
    return await transaction(async (tx) => {
      const { count } = await tx.sentList.updateMany({
        where: shoppable(userId, id),
        data: { finishedAt: new Date(), version: { increment: 1 } },
      });
      // Also the answer to finishing twice.
      if (!count) return (await findFinished(tx, userId, id)) ? "finished" : "gone";
      const left = await tx.sentItem.count({ where: { sentListId: id, mark: null } });
      if (left > unmarked) throw new MoreUnmarked();
      return "finished";
    });
  } catch (error) {
    if (error instanceof MoreUnmarked) return "unmarked";
    throw error;
  }
}

export async function reopenList(userId: string, id: string): Promise<"reopened" | "gone"> {
  if (!isId(id)) return "gone";
  await getPrisma().sentList.updateMany({
    where: shoppable(userId, id, true),
    data: { finishedAt: null, version: { increment: 1 } },
  });
  // Also the answer to reopening twice.
  const row = await getPrisma().sentList.findFirst({
    where: shoppable(userId, id),
    select: { id: true },
  });
  return row ? "reopened" : "gone";
}

/** What an open page of a list asks for again and again, or null. */
export async function getShopping(userId: string, id: string, side: "inbox" | "sent") {
  if (!isId(id)) return null;
  const row = await getPrisma().sentList.findFirst({
    where: { id, ...(side === "inbox" ? inInbox(userId) : inSent(userId)) },
    select: {
      status: true,
      finishedAt: true,
      version: true,
      items: { where: { mark: { not: null } }, select: { id: true, mark: true } },
    },
  });
  if (!row) return null;
  return {
    status: row.status,
    finished: row.finishedAt !== null,
    version: row.version,
    marks: Object.fromEntries(row.items.map((item) => [item.id, item.mark!])),
  };
}

export type Shopping = NonNullable<Awaited<ReturnType<typeof getShopping>>>;
