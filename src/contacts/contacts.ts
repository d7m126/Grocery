// Contacts, contact requests and blocks. The functions trust `me`, so callers
// pass the signed-in user from requireUser.
//
// Privacy: nothing returned to the sender of a request may depend on whether
// the number has an account, or has declined or blocked them.
import type { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/lib/prisma";
import { withdrawBetween } from "@/sending/withdraw";

export const MAX_CONTACTS = 500;
export const MAX_REQUESTS_PER_DAY = 20;

const DAY_MS = 24 * 60 * 60_000;

type Me = { id: string; phone: string | null };

export type Person = { id: string; name: string; phone: string | null; email: string | null };

export type AddResult =
  | "sent"
  | "nowContacts"
  | "self"
  | "alreadyContact"
  | "alreadySent"
  | "blockedByYou"
  | "dailyLimit"
  | "contactLimit"
  | "cannotAccept";

export type AcceptResult = "accepted" | "notFound" | "contactLimit" | "cannotAccept";

type Tx = Prisma.TransactionClient;

/** What a user's changes are locked by. */
export const lockKey = (user: Me) => user.phone ?? user.id;

/**
 * Matches the requests sent to this number. Never those of others when there is
 * no number: an empty list matches nothing.
 */
export const sentTo = (phone: string | null) => ({
  phone: { in: phone === null ? [] : [phone] },
});

/**
 * Holds off every other change involving any of these numbers, or users without
 * one (see lockKey), until the transaction ends.
 */
export async function lockPhones(tx: Tx, phones: string[]) {
  // Always in the same order, so that two requests cannot deadlock.
  for (const phone of [...phones].sort()) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(3, hashtext(${phone}))`;
  }
}

/**
 * Runs `work` while no other change involving either number can run, so that
 * checks and limits hold under parallel requests. Everything that changes
 * contacts goes through here.
 */
function locked<T>(phones: [string, string], work: (tx: Tx) => Promise<T>): Promise<T> {
  return getPrisma().$transaction(
    async (tx) => {
      await lockPhones(tx, phones);
      return work(tx);
    },
    // Requests queue for the locks, so allow more than the default 2 seconds.
    { maxWait: 10_000, timeout: 10_000 },
  );
}

// IDs come from forms; anything else would make the database query fail.
const isId = (id: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);

/** The key of a contact row: the smaller ID first. */
export const pair = (one: string, other: string) => {
  const [userAId, userBId] = [one.toLowerCase(), other.toLowerCase()].sort();
  return { userAId, userBId };
};

const contactOf = (tx: Tx, one: string, other: string) =>
  tx.contact.findUnique({ where: { userAId_userBId: pair(one, other) } });

const contactCount = (tx: Tx, userId: string) =>
  tx.contact.count({ where: { OR: [{ userAId: userId }, { userBId: userId }] } });

const blockOf = (tx: Tx, blockerId: string, blockedId: string) =>
  tx.block.findUnique({ where: { blockerId_blockedId: { blockerId, blockedId } } });

/** Makes two users contacts and clears the requests between them. */
async function connect(
  tx: Tx,
  me: Me,
  other: Me,
): Promise<Exclude<AcceptResult, "notFound">> {
  if (!(await contactOf(tx, me.id, other.id))) {
    if ((await contactCount(tx, me.id)) >= MAX_CONTACTS) return "contactLimit";
    if ((await contactCount(tx, other.id)) >= MAX_CONTACTS) return "cannotAccept";
    await tx.contact.create({ data: pair(me.id, other.id) });
  }
  await tx.contactRequest.deleteMany({
    where: {
      OR: [
        { senderId: me.id, ...sentTo(other.phone) },
        { senderId: other.id, ...sentTo(me.phone) },
      ],
    },
  });
  return "accepted";
}

/** Asks the owner of a number (in E.164 form) to become a contact. */
export async function addContact(me: Me, phone: string): Promise<AddResult> {
  if (phone === me.phone) return "self";

  return locked([lockKey(me), phone], async (tx): Promise<AddResult> => {
    const other = await tx.user.findUnique({
      where: { phone },
      select: { id: true, phone: true },
    });
    let blockedByThem = false;
    if (other) {
      if (await blockOf(tx, me.id, other.id)) return "blockedByYou";
      if (await contactOf(tx, me.id, other.id)) return "alreadyContact";

      // Their request is waiting for me: asking them is accepting it.
      const theirs = await tx.contactRequest.findFirst({
        where: { senderId: other.id, ...sentTo(me.phone), hiddenAt: null },
      });
      if (theirs) {
        const result = await connect(tx, me, other);
        return result === "accepted" ? "nowContacts" : result;
      }
      blockedByThem = (await blockOf(tx, other.id, me.id)) !== null;
    }

    const mine = await tx.contactRequest.findUnique({
      where: { senderId_phone: { senderId: me.id, phone } },
    });
    if (mine) return "alreadySent";
    if ((await contactCount(tx, me.id)) >= MAX_CONTACTS) return "contactLimit";

    const now = Date.now();
    const dayAgo = new Date(now - DAY_MS);
    await tx.contactRequestLog.deleteMany({
      where: { senderId: me.id, createdAt: { lte: dayAgo } },
    });
    const today = await tx.contactRequestLog.count({ where: { senderId: me.id } });
    if (today >= MAX_REQUESTS_PER_DAY) return "dailyLimit";

    await tx.contactRequestLog.create({ data: { senderId: me.id, createdAt: new Date(now) } });
    await tx.contactRequest.create({
      data: { senderId: me.id, phone, hiddenAt: blockedByThem ? new Date(now) : null },
    });
    return "sent";
  });
}

/** A request that `me` received, with its sender. */
const received = (tx: Tx, me: Me, requestId: string) =>
  tx.contactRequest.findFirst({
    where: { id: requestId, ...sentTo(me.phone) },
    select: { hiddenAt: true, sender: { select: { id: true, phone: true } } },
  });

/** Runs `work` on a received request, locked. Other people's IDs are not found. */
async function withReceived<T>(
  me: Me,
  requestId: string,
  work: (tx: Tx, request: NonNullable<Awaited<ReturnType<typeof received>>>) => Promise<T>,
): Promise<T | "notFound"> {
  if (!isId(requestId)) return "notFound";
  const found = await received(getPrisma(), me, requestId);
  if (!found) return "notFound";

  return locked([lockKey(me), lockKey(found.sender)], async (tx) => {
    // It may be gone by the time the lock is ours.
    const request = await received(tx, me, requestId);
    return request ? work(tx, request) : "notFound";
  });
}

export function acceptRequest(me: Me, requestId: string): Promise<AcceptResult> {
  return withReceived(me, requestId, async (tx, { hiddenAt, sender }) =>
    hiddenAt ? "notFound" : connect(tx, me, sender),
  );
}

export function declineRequest(me: Me, requestId: string): Promise<"declined" | "notFound"> {
  return withReceived(me, requestId, async (tx, { hiddenAt }) => {
    if (!hiddenAt) {
      await tx.contactRequest.update({ where: { id: requestId }, data: { hiddenAt: new Date() } });
    }
    return "declined" as const;
  });
}

/** Withdraws a request that `me` sent. It still counts for the daily limit. */
export async function cancelRequest(
  me: Me,
  requestId: string,
): Promise<"cancelled" | "notFound"> {
  if (!isId(requestId)) return "notFound";
  const where = { id: requestId, senderId: me.id };
  const found = await getPrisma().contactRequest.findFirst({ where });
  if (!found) return "notFound";

  return locked([lockKey(me), found.phone], async (tx) => {
    const { count } = await tx.contactRequest.deleteMany({ where });
    return count ? "cancelled" : "notFound";
  });
}

export async function removeContact(me: Me, userId: string): Promise<"removed" | "notFound"> {
  if (!isId(userId)) return "notFound";
  const other = await getPrisma().user.findUnique({
    where: { id: userId },
    select: { id: true, phone: true },
  });
  if (!other) return "notFound";

  return locked([lockKey(me), lockKey(other)], async (tx) => {
    const { count } = await tx.contact.deleteMany({ where: pair(me.id, userId) });
    if (count) await withdrawBetween(tx, me.id, userId);
    return count ? "removed" : "notFound";
  });
}

/** Blocks, removing the contact and the requests in both directions. */
async function block(tx: Tx, me: Me, other: Me) {
  await tx.block.createMany({
    data: { blockerId: me.id, blockedId: other.id },
    skipDuplicates: true,
  });
  await tx.contact.deleteMany({ where: pair(me.id, other.id) });
  await withdrawBetween(tx, me.id, other.id);
  await tx.contactRequest.deleteMany({ where: { senderId: me.id, ...sentTo(other.phone) } });
  // Kept, so that they still see it as waiting.
  await tx.contactRequest.updateMany({
    where: { senderId: other.id, ...sentTo(me.phone), hiddenAt: null },
    data: { hiddenAt: new Date() },
  });
}

/** Blocks the sender of a request that `me` received. */
export function blockSender(me: Me, requestId: string): Promise<"blocked" | "notFound"> {
  return withReceived(me, requestId, async (tx, { hiddenAt, sender }) => {
    // A request hidden without being blocked was declined, and is gone.
    if (hiddenAt && !(await blockOf(tx, me.id, sender.id))) return "notFound" as const;
    await block(tx, me, sender);
    return "blocked" as const;
  });
}

/**
 * Blocks a contact. Only contacts: blocking any user ID would show their name
 * and number in the blocked list.
 */
export async function blockContact(me: Me, userId: string): Promise<"blocked" | "notFound"> {
  if (!isId(userId) || userId === me.id) return "notFound";
  const other = await getPrisma().user.findUnique({
    where: { id: userId },
    select: { id: true, phone: true },
  });
  if (!other) return "notFound";

  return locked([lockKey(me), lockKey(other)], async (tx) => {
    if (!(await contactOf(tx, me.id, other.id)) && !(await blockOf(tx, me.id, other.id))) {
      return "notFound" as const;
    }
    await block(tx, me, other);
    return "blocked" as const;
  });
}

/** Does not bring the contact back. */
export async function unblock(me: Me, userId: string): Promise<"unblocked" | "notFound"> {
  if (!isId(userId)) return "notFound";
  const { count } = await getPrisma().block.deleteMany({
    where: { blockerId: me.id, blockedId: userId },
  });
  return count ? "unblocked" : "notFound";
}

const person = { select: { id: true, name: true, phone: true, email: true } } as const;

// Everyone who sent a request, or is a contact or blocked, has given a name.
const named = (user: Omit<Person, "name"> & { name: string | null }): Person => ({
  ...user,
  name: user.name ?? "",
});

/** The contacts of a user, in no particular order. */
export async function listContacts(userId: string): Promise<Person[]> {
  const rows = await getPrisma().contact.findMany({
    where: { OR: [{ userAId: userId }, { userBId: userId }] },
    select: { userA: person, userB: person },
  });
  return rows.map(({ userA, userB }) => named(userA.id === userId ? userB : userA));
}

export async function areContacts(userId: string, otherId: string): Promise<boolean> {
  if (!isId(userId) || !isId(otherId)) return false;
  return (await contactOf(getPrisma(), userId, otherId)) !== null;
}

/** Everything the contacts page shows. */
export async function contactsOverview(me: Me) {
  const newestFirst = { createdAt: "desc" } as const;
  const [incoming, outgoing, contacts, blocked] = await Promise.all([
    getPrisma().contactRequest.findMany({
      where: { ...sentTo(me.phone), hiddenAt: null },
      orderBy: newestFirst,
      select: { id: true, sender: person },
    }),
    // Only the number: nothing about the account behind it.
    getPrisma().contactRequest.findMany({
      where: { senderId: me.id },
      orderBy: newestFirst,
      select: { id: true, phone: true },
    }),
    listContacts(me.id),
    getPrisma().block.findMany({
      where: { blockerId: me.id },
      orderBy: newestFirst,
      select: { blocked: person },
    }),
  ]);

  return {
    /** `id` is the request's. */
    incoming: incoming.map(({ id, sender }) => ({ ...named(sender), id })),
    outgoing,
    contacts,
    blocked: blocked.map((row) => named(row.blocked)),
  };
}
