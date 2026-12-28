// Lists sent to contacts. The functions trust the signed-in user they are given,
// so callers pass the one from requireUser. A sent list that this user cannot
// see is treated exactly like one that does not exist.
import { createHash, randomUUID } from "node:crypto";

import { lockPhones, pair } from "@/contacts/contacts";
import type { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/lib/prisma";
import { asUuid } from "@/lists/item";
import { isId, keyedId, lockHousehold, lockLists } from "@/lists/lists";

export const MAX_SENDS_PER_DAY = 50;
export const MAX_WAITING_PER_PERSON = 10;

const DAY_MS = 24 * 60 * 60_000;

export type SendResult =
  | "sent"
  | "listGone"
  | "empty"
  | "noRecipients"
  | "notContact"
  | "dailyLimit"
  | { waitingLimit: string };

/**
 * Sends a copy of a list to each recipient, or to none of them. `key` is from
 * the form: the same form sent twice sends once, unless the list has changed in
 * between, as a page brought back by Back keeps its key.
 */
export async function sendList(
  me: { id: string; phone: string },
  listId: string,
  recipientIds: string[],
  key: string,
): Promise<SendResult> {
  if (!isId(listId)) return "listGone";
  const ids = [...new Set(recipientIds.map((id) => id.toLowerCase()))];
  if (ids.length === 0) return "noRecipients";
  if (!ids.every((id) => isId(id) && id !== me.id)) return "notContact";
  // Also keeps the number of locks small.
  if (ids.length > MAX_SENDS_PER_DAY) return "dailyLimit";

  const recipients = await getPrisma().user.findMany({
    where: { id: { in: ids } },
    select: { id: true, phone: true },
  });
  if (recipients.length !== ids.length) return "notContact";

  return getPrisma().$transaction(
    async (tx): Promise<SendResult> => {
      // The locks of contact changes, then the one of list changes, which
      // nothing holds while it waits for the others.
      await lockPhones(tx, [me.phone, ...recipients.map((user) => user.phone)]);
      await lockLists(tx, me.id);

      // A household list can be sent by any member: not while they are removed.
      const inHousehold = { household: { members: { some: { userId: me.id } } } };
      const shared = await tx.groceryList.findFirst({
        where: { id: listId, ...inHousehold },
        select: { householdId: true },
      });
      if (shared) await lockHousehold(tx, shared.householdId!);

      const list = await tx.groceryList.findFirst({
        where: { id: listId, OR: [{ ownerId: me.id }, inHousehold] },
        select: {
          name: true,
          items: {
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            select: { name: true, quantity: true, unit: true, note: true },
          },
        },
      });

      // A log ID starts with the form and the recipient and ends with what the
      // list held, so a repeat is still found when the list is gone.
      const content = createHash("sha256").update(JSON.stringify(list)).digest("hex");
      const sends = ids.map((recipientId) => {
        const id = keyedId(key, me.id, listId.toLowerCase(), recipientId) ?? randomUUID();
        const start = id.slice(0, 19);
        return { recipientId, start, logId: start + asUuid(content).slice(19) };
      });
      const logged = await tx.sendLog.findMany({
        where: {
          senderId: me.id,
          OR: sends.map(({ start }) => ({
            id: { gte: `${start}0000-000000000000`, lte: `${start}ffff-ffffffffffff` },
          })),
        },
        select: { id: true },
      });

      if (!list || list.items.length === 0) {
        const repeat = sends.every(({ start }) => logged.some((row) => row.id.startsWith(start)));
        if (repeat) return "sent";
        return list ? "empty" : "listGone";
      }
      const fresh = sends.filter((send) => !logged.some((row) => row.id === send.logId));
      if (fresh.length === 0) return "sent";

      const contacts = await tx.contact.count({
        where: { OR: fresh.map((send) => pair(me.id, send.recipientId)) },
      });
      if (contacts !== fresh.length) return "notContact";

      const now = new Date();
      await tx.sendLog.deleteMany({
        where: { senderId: me.id, createdAt: { lte: new Date(now.getTime() - DAY_MS) } },
      });
      const today = await tx.sendLog.count({ where: { senderId: me.id } });
      if (today + fresh.length > MAX_SENDS_PER_DAY) return "dailyLimit";

      const waiting = await tx.sentList.groupBy({
        by: ["recipientId"],
        where: {
          senderId: me.id,
          recipientId: { in: fresh.map((send) => send.recipientId) },
          status: "waiting",
        },
        _count: true,
      });
      const full = waiting.find((row) => row._count >= MAX_WAITING_PER_PERSON);
      if (full) return { waitingLimit: full.recipientId };

      for (const { recipientId, logId } of fresh) {
        await tx.sendLog.create({ data: { id: logId, senderId: me.id, createdAt: now } });
        await tx.sentList.create({
          data: {
            senderId: me.id,
            recipientId,
            name: list.name,
            createdAt: now,
            items: {
              createMany: { data: list.items.map((item, position) => ({ ...item, position })) },
            },
          },
        });
      }
      return "sent";
    },
    // Requests queue for the locks, and a long list to many people takes a while.
    { maxWait: 10_000, timeout: 20_000 },
  );
}

/**
 * What the recipient can see: every list sent to them, also a declined one, until
 * they remove it. What may change one asks for its status too.
 */
export const inInbox = (userId: string) =>
  ({ recipientId: userId, recipientRemovedAt: null }) satisfies Prisma.SentListWhereInput;

/** What is in the sender's sent view. */
export const inSent = (userId: string) =>
  ({ senderId: userId, senderRemovedAt: null }) satisfies Prisma.SentListWhereInput;

/** Lists that are waiting or being shopped, for the Lists page. */
export const activeSent = {
  status: { not: "declined" },
  finishedAt: null,
} satisfies Prisma.SentListWhereInput;

/** Finished and declined lists, for History. */
export const pastSent = {
  OR: [{ status: "declined" }, { finishedAt: { not: null } }],
} satisfies Prisma.SentListWhereInput;

/** The ID of the latest list in the sender's view that went to this person. */
export async function newestSentTo(senderId: string, recipientId: string) {
  const row = await getPrisma().sentList.findFirst({
    where: { ...inSent(senderId), recipientId },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    select: { id: true },
  });
  return row?.id;
}

/** Changes whenever the lists of a view, or what they show about them, do. */
export async function viewStamp(userId: string, side: "inbox" | "sent") {
  const rows = await getPrisma().sentList.findMany({
    where: side === "inbox" ? inInbox(userId) : inSent(userId),
    orderBy: { id: "asc" },
    select: { id: true, status: true, version: true },
  });
  return createHash("sha256").update(JSON.stringify(rows)).digest("base64url");
}

/** What a card shows of the shopping, read with the list. */
const shopping = {
  finishedAt: true,
  items: { where: { mark: { not: null } }, select: { mark: true } },
} satisfies Prisma.SentListSelect;

const progress = (finishedAt: Date | null, marked: unknown[]) => ({
  finished: finishedAt !== null,
  done: marked.length,
});

/** Waiting lists first, then the others; the newest first. `which` narrows them. */
export async function listInbox(userId: string, which?: Prisma.SentListWhereInput) {
  const rows = await getPrisma().sentList.findMany({
    where: { ...inInbox(userId), ...which },
    // The statuses sort in the order the schema lists them.
    orderBy: [{ status: "asc" }, { createdAt: "desc" }, { id: "asc" }],
    select: {
      id: true,
      name: true,
      status: true,
      createdAt: true,
      sender: { select: { name: true } },
      _count: { select: { items: true } },
      ...shopping,
    },
  });
  return rows.map(({ sender, _count, finishedAt, items, ...row }) => ({
    ...row,
    person: sender.name ?? "",
    itemCount: _count.items,
    ...progress(finishedAt, items),
  }));
}

/** Newest first. `which` narrows them. */
export async function listSent(userId: string, which?: Prisma.SentListWhereInput) {
  const rows = await getPrisma().sentList.findMany({
    where: { ...inSent(userId), ...which },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    select: {
      id: true,
      name: true,
      status: true,
      createdAt: true,
      recipient: { select: { name: true } },
      _count: { select: { items: true } },
      ...shopping,
    },
  });
  return rows.map(({ recipient, _count, finishedAt, items, ...row }) => ({
    ...row,
    person: recipient.name ?? "",
    total: _count.items,
    ...progress(finishedAt, items),
  }));
}

const details = {
  id: true,
  name: true,
  status: true,
  createdAt: true,
  finishedAt: true,
  version: true,
  sender: { select: { name: true } },
  recipient: { select: { name: true } },
  items: {
    orderBy: { position: "asc" },
    select: { id: true, name: true, quantity: true, unit: true, note: true, mark: true },
  },
} satisfies Prisma.SentListSelect;

/** One list with its items as the recipient or the sender sees it, or null. */
export async function getSentList(userId: string, id: string, side: "inbox" | "sent") {
  if (!isId(id)) return null;
  const row = await getPrisma().sentList.findFirst({
    where: { id, ...(side === "inbox" ? inInbox(userId) : inSent(userId)) },
    select: details,
  });
  if (!row) return null;
  const { sender, recipient, items, finishedAt, ...list } = row;
  return {
    ...list,
    finished: finishedAt !== null,
    person: (side === "inbox" ? sender : recipient).name ?? "",
    items: items.map((item) => ({ ...item, quantity: item.quantity?.toString() ?? null })),
  };
}

// Each change below is a single statement that only matches the state it starts
// from, so that of two that race, one wins.

export async function acceptList(
  userId: string,
  id: string,
): Promise<"accepted" | "answered" | "gone"> {
  if (!isId(id)) return "gone";
  await getPrisma().sentList.updateMany({
    where: { id, recipientId: userId, status: "waiting" },
    data: { status: "accepted", version: { increment: 1 } },
  });
  // Also the answer to accepting twice.
  const row = await getPrisma().sentList.findFirst({
    where: { id, ...inInbox(userId) },
    select: { status: true },
  });
  if (!row) return "gone";
  return row.status === "accepted" ? "accepted" : "answered";
}

export async function declineList(
  userId: string,
  id: string,
): Promise<"declined" | "answered" | "gone"> {
  if (!isId(id)) return "gone";
  await getPrisma().sentList.updateMany({
    where: { id, recipientId: userId, status: "waiting" },
    data: { status: "declined", version: { increment: 1 } },
  });
  const row = await getPrisma().sentList.findFirst({
    where: { id, recipientId: userId, recipientRemovedAt: null },
    select: { status: true },
  });
  if (!row) return "gone";
  return row.status === "declined" ? "declined" : "answered";
}

export async function cancelList(
  userId: string,
  id: string,
): Promise<"cancelled" | "answered" | "gone"> {
  if (!isId(id)) return "gone";
  const { count } = await getPrisma().sentList.deleteMany({
    where: { id, senderId: userId, status: "waiting" },
  });
  if (count) return "cancelled";
  const row = await getPrisma().sentList.findFirst({
    where: { id, ...inSent(userId) },
    select: { id: true },
  });
  return row ? "answered" : "gone";
}

/** Deletes the row if neither of the two can see it any more. */
const deleteUnseen = (tx: Prisma.TransactionClient, id: string) =>
  tx.sentList.deleteMany({
    where: {
      id,
      senderRemovedAt: { not: null },
      recipientRemovedAt: { not: null },
    },
  });

/**
 * Whether the list that was just removed was still on the Lists page, not in
 * History. Its row is locked by the removal, so it cannot change meanwhile.
 */
const wasUnfinished = async (tx: Prisma.TransactionClient, id: string) =>
  (await tx.sentList.count({ where: { id, ...activeSent } })) > 0;

/**
 * Removes an accepted or declined list from what the recipient sees. `unfinished`
 * is called for one that was still being shopped.
 */
export async function removeReceived(
  userId: string,
  id: string,
  unfinished?: () => void,
): Promise<"removed" | "gone"> {
  if (!isId(id)) return "gone";
  return getPrisma().$transaction(async (tx) => {
    const { count } = await tx.sentList.updateMany({
      where: { id, ...inInbox(userId), status: { not: "waiting" } },
      data: { recipientRemovedAt: new Date() },
    });
    if (!count) return "gone";
    if (await wasUnfinished(tx, id)) unfinished?.();
    await deleteUnseen(tx, id);
    return "removed";
  });
}

/** The same for the sender. */
export async function removeSent(
  userId: string,
  id: string,
  unfinished?: () => void,
): Promise<"removed" | "gone"> {
  if (!isId(id)) return "gone";
  return getPrisma().$transaction(async (tx) => {
    const { count } = await tx.sentList.updateMany({
      where: { id, ...inSent(userId), status: { not: "waiting" } },
      data: { senderRemovedAt: new Date() },
    });
    if (!count) return "gone";
    if (await wasUnfinished(tx, id)) unfinished?.();
    await deleteUnseen(tx, id);
    return "removed";
  });
}
