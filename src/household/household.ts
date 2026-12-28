// Households, their members and invitations. As in the other modules, the
// functions trust the signed-in user they are given. A household or invitation
// that is not the user's is treated exactly like one that does not exist.
//
// Privacy: members see each other's names only, and someone invited sees only
// the name of the household and who invited them. The owner cannot tell whether
// an invited person is in another household.
import { createHash, randomUUID } from "node:crypto";

import { lockPhones, listContacts, pair } from "@/contacts/contacts";
import type { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/lib/prisma";
import { isId, keyedId, listLists, lockHousehold } from "@/lists/lists";

export const MAX_MEMBERS = 10;
export const MAX_WAITING_INVITES = 20;
export const MAX_INVITES_PER_DAY = 50;

const DAY_MS = 24 * 60 * 60_000;

type Me = { id: string; phone: string };
type Tx = Prisma.TransactionClient;

/** Requests queue for the locks, so allow more than the default 2 seconds. */
const transaction = <T>(work: (tx: Tx) => Promise<T>) =>
  getPrisma().$transaction(work, { maxWait: 10_000, timeout: 10_000 });

/** The household that the user is in, or null. */
export async function householdOf(userId: string) {
  const member = await getPrisma().householdMember.findUnique({
    where: { userId },
    select: { householdId: true },
  });
  return member?.householdId ?? null;
}

/** The household that the user is in, by name and size, or null. */
export async function householdSummary(userId: string) {
  const household = await getPrisma().household.findFirst({
    where: { members: { some: { userId } } },
    select: { id: true, name: true, _count: { select: { members: true } } },
  });
  return household && { id: household.id, name: household.name, members: household._count.members };
}

const isMember = async (tx: Tx, userId: string, householdId: string) =>
  (await tx.householdMember.findFirst({
    where: { userId, householdId },
    select: { userId: true },
  })) !== null;

/** The member who joined first is the owner. */
const ownerOf = async (tx: Tx, householdId: string) =>
  (
    await tx.householdMember.findFirst({
      where: { householdId },
      orderBy: { seq: "asc" },
      select: { userId: true },
    })
  )?.userId;

/** Makes the user a member, unless they are in a household by now. */
const join = async (tx: Tx, userId: string, householdId: string) =>
  (await tx.householdMember.createMany({ data: { userId, householdId }, skipDuplicates: true }))
    .count === 1;

/** Thrown to undo creating or accepting. */
class AlreadyMember extends Error {}

/** `key` is from the form: sending the same form twice makes one household. */
export async function createHousehold(
  userId: string,
  key: string,
  name: string,
): Promise<"created" | "inHousehold"> {
  const keyed = keyedId(key, userId, "household") ?? randomUUID();
  try {
    return await transaction(async (tx) => {
      // Holds off the same form sent a second time.
      await lockHousehold(tx, keyed);
      const found = await tx.household.findUnique({ where: { id: keyed } });
      const mine = await tx.householdMember.findUnique({ where: { userId } });
      if (mine) {
        return mine.householdId === keyed && found?.name === name ? "created" : "inHousehold";
      }
      // The key of a household that the user has left makes a new one.
      const id = found ? randomUUID() : keyed;
      await tx.household.create({ data: { id, name } });
      if (!(await join(tx, userId, id))) throw new AlreadyMember();
      return "created";
    });
  } catch (error) {
    if (error instanceof AlreadyMember) return "inHousehold";
    throw error;
  }
}

export type InviteResult =
  | "invited"
  | "gone"
  | "notContact"
  | "alreadyMember"
  | "full"
  | "waitingLimit"
  | "dailyLimit";

/**
 * The owner invites a contact. `key` is from the form: the same form sent twice
 * invites once, even if the invitation has been answered in between.
 */
export async function invite(
  me: Me,
  householdId: string,
  recipientId: string,
  key: string,
): Promise<InviteResult> {
  if (!isId(householdId)) return "gone";
  if (!isId(recipientId) || recipientId === me.id) return "notContact";
  // Before the recipient is looked up, so that a household of someone else never
  // says whether a user exists. Checked again under the lock.
  if ((await ownerOf(getPrisma(), householdId)) !== me.id) return "gone";
  const recipient = await getPrisma().user.findUnique({
    where: { id: recipientId },
    select: { id: true, phone: true },
  });
  if (!recipient) return "notContact";

  return transaction(async (tx): Promise<InviteResult> => {
    // The locks of contact changes first, then the household's.
    await lockPhones(tx, [me.phone, recipient.phone]);
    await lockHousehold(tx, householdId);
    if ((await ownerOf(tx, householdId)) !== me.id) return "gone";
    if (!(await tx.contact.findUnique({ where: { userAId_userBId: pair(me.id, recipient.id) } }))) {
      return "notContact";
    }

    const logId =
      keyedId(key, me.id, householdId.toLowerCase(), recipient.id) ?? randomUUID();
    if (await tx.householdInviteLog.findUnique({ where: { id: logId } })) return "invited";
    if (await isMember(tx, recipient.id, householdId)) return "alreadyMember";
    const where = { householdId, recipientId: recipient.id };
    if (await tx.householdInvite.findFirst({ where })) return "invited";
    if ((await tx.householdMember.count({ where: { householdId } })) >= MAX_MEMBERS) {
      return "full";
    }
    if ((await tx.householdInvite.count({ where: { householdId } })) >= MAX_WAITING_INVITES) {
      return "waitingLimit";
    }

    const now = new Date();
    await tx.householdInviteLog.deleteMany({
      where: { senderId: me.id, createdAt: { lte: new Date(now.getTime() - DAY_MS) } },
    });
    const today = await tx.householdInviteLog.count({ where: { senderId: me.id } });
    if (today >= MAX_INVITES_PER_DAY) return "dailyLimit";

    await tx.householdInviteLog.create({ data: { id: logId, senderId: me.id, createdAt: now } });
    await tx.householdInvite.create({ data: { ...where, senderId: me.id, createdAt: now } });
    return "invited";
  });
}

export async function cancelInvite(userId: string, id: string): Promise<"cancelled" | "gone"> {
  if (!isId(id)) return "gone";
  const found = await getPrisma().householdInvite.findFirst({
    where: { id, senderId: userId },
    select: { householdId: true },
  });
  if (!found) return "gone";
  return transaction(async (tx) => {
    await lockHousehold(tx, found.householdId);
    const { count } = await tx.householdInvite.deleteMany({ where: { id, senderId: userId } });
    return count ? "cancelled" : "gone";
  });
}

export type AcceptResult = "accepted" | "gone" | "inHousehold" | "full";

/** `householdId` is from the form, to know a second accept by. */
export async function acceptInvite(
  me: Me,
  id: string,
  householdId: string,
): Promise<AcceptResult> {
  const where = { id, recipientId: me.id };
  // A malformed ID is answered like an unknown one.
  const found = isId(id)
    ? await getPrisma().householdInvite.findFirst({
        where,
        select: { householdId: true, sender: { select: { phone: true } } },
      })
    : null;
  // Also the answer to accepting twice.
  const already = async (tx: Tx) =>
    isId(householdId) && (await isMember(tx, me.id, householdId)) ? "accepted" : "gone";
  if (!found) return already(getPrisma());

  const accept = async (tx: Tx): Promise<AcceptResult> => {
    // As for inviting, so that the contact cannot end meanwhile.
    await lockPhones(tx, [me.phone, found.sender.phone]);
    await lockHousehold(tx, found.householdId);
    if (!(await tx.householdInvite.findFirst({ where, select: { id: true } }))) {
      return already(tx);
    }
    const mine = await tx.householdMember.findUnique({ where: { userId: me.id } });
    if (mine && mine.householdId !== found.householdId) return "inHousehold";
    if (!mine) {
      const members = await tx.householdMember.count({
        where: { householdId: found.householdId },
      });
      if (members >= MAX_MEMBERS) return "full";
    }
    // Consumed before joining: without the invitation there is no joining.
    if (!(await tx.householdInvite.deleteMany({ where })).count) return already(tx);
    // In another household by now: the invitation stays.
    if (!mine && !(await join(tx, me.id, found.householdId))) throw new AlreadyMember();
    return "accepted";
  };

  try {
    return await transaction(accept);
  } catch (error) {
    if (error instanceof AlreadyMember) return "inHousehold";
    throw error;
  }
}

export async function declineInvite(userId: string, id: string): Promise<"declined" | "gone"> {
  if (!isId(id)) return "gone";
  const found = await getPrisma().householdInvite.findFirst({
    where: { id, recipientId: userId },
    select: { householdId: true },
  });
  if (!found) return "gone";
  return transaction(async (tx) => {
    // So that it cannot be accepted and declined at once.
    await lockHousehold(tx, found.householdId);
    const { count } = await tx.householdInvite.deleteMany({ where: { id, recipientId: userId } });
    return count ? "declined" : "gone";
  });
}

/**
 * Leaves the household; the lists stay with it. The last member takes it and its
 * lists with them, but only with `last`: the warning that they saw said so.
 * Invitations that the leaver sent are withdrawn.
 */
export async function leaveHousehold(
  userId: string,
  householdId: string,
  last: boolean,
): Promise<"left" | "lastMember"> {
  // Also the answer to leaving twice, and to leaving after being removed.
  if (!isId(householdId)) return "left";
  return transaction(async (tx) => {
    await lockHousehold(tx, householdId);
    if (!(await isMember(tx, userId, householdId))) return "left";
    const members = await tx.householdMember.count({ where: { householdId } });
    if (members === 1) {
      if (!last) return "lastMember";
      await tx.household.delete({ where: { id: householdId } });
      return "left";
    }
    await tx.householdMember.delete({ where: { userId } });
    await tx.householdInvite.deleteMany({ where: { householdId, senderId: userId } });
    return "left";
  });
}

/** The owner removes another member. */
export async function removeMember(
  userId: string,
  householdId: string,
  memberId: string,
): Promise<"removed" | "gone"> {
  if (!isId(householdId) || !isId(memberId) || memberId === userId) return "gone";
  return transaction(async (tx) => {
    await lockHousehold(tx, householdId);
    if ((await ownerOf(tx, householdId)) !== userId) return "gone";
    const { count } = await tx.householdMember.deleteMany({
      where: { userId: memberId, householdId },
    });
    return count ? "removed" : "gone";
  });
}

/** The invitations waiting for a user. */
const invitationsFor = async (userId: string) =>
  (
    await getPrisma().householdInvite.findMany({
      where: { recipientId: userId },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        householdId: true,
        household: { select: { name: true } },
        sender: { select: { name: true } },
      },
    })
  ).map(({ id, householdId, household, sender }) => ({
    id,
    householdId,
    household: household.name,
    from: sender.name ?? "",
  }));

async function ownHousehold(userId: string, householdId: string) {
  const household = await getPrisma().household.findFirst({
    where: { id: householdId, members: { some: { userId } } },
    select: {
      id: true,
      name: true,
      members: {
        orderBy: { seq: "asc" },
        select: { userId: true, user: { select: { name: true } } },
      },
      invites: {
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { id: true, recipientId: true, recipient: { select: { name: true } } },
      },
    },
  });
  if (!household) return null;

  const members = household.members.map((member, index) => ({
    id: member.userId,
    name: member.user.name ?? "",
    owner: index === 0,
    me: member.userId === userId,
  }));
  const isOwner = members[0]?.id === userId;
  // Only the owner sees who is invited, and who could be.
  const taken = new Set([
    ...members.map((member) => member.id),
    ...household.invites.map((row) => row.recipientId),
  ]);

  return {
    id: household.id,
    name: household.name,
    isOwner,
    members,
    invites: isOwner
      ? household.invites.map(({ id, recipient }) => ({ id, name: recipient.name ?? "" }))
      : [],
    contacts: isOwner
      ? (await listContacts(userId))
          .filter((person) => !taken.has(person.id))
          .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
      : [],
    lists: await listLists({ userId, householdId: household.id }),
  };
}

/**
 * Everything the household page shows, and a stamp that changes whenever any of
 * it does.
 */
export async function householdOverview(userId: string) {
  const householdId = await householdOf(userId);
  const overview = {
    household: householdId ? await ownHousehold(userId, householdId) : null,
    invitations: await invitationsFor(userId),
  };
  const stamp = createHash("sha256").update(JSON.stringify(overview)).digest("base64url");
  return { ...overview, stamp };
}
