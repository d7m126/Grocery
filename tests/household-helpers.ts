import { expect } from "vitest";

import { createHousehold, invite, householdOf } from "@/household/household";
import { getPrisma } from "@/lib/prisma";
import { createList } from "@/lists/lists";

import { newUser, type TestUser } from "./contacts-helpers";
import { befriend } from "./sending-helpers";

export const create = async (user: TestUser, name = "Home") => {
  expect(await createHousehold(user.id, crypto.randomUUID(), name)).toBe("created");
  return (await householdOf(user.id))!;
};

/** Written straight to the database; joining order is the order of the calls. */
export const join = (user: TestUser, householdId: string) =>
  getPrisma().householdMember.create({ data: { userId: user.id, householdId } });

/** A household whose first user is the owner; the others are members and the owner's contacts. */
export async function home(others = 1) {
  const owner = await newUser("Owner");
  const householdId = await create(owner);
  const members: TestUser[] = [];
  for (let i = 0; i < others; i++) {
    const member = await newUser(`Member ${i + 1}`);
    await befriend(owner, member);
    await join(member, householdId);
    members.push(member);
  }
  return { owner, members, householdId };
}

/** A contact of the owner with a waiting invitation. */
export async function invited(owner: TestUser, householdId: string, user?: TestUser) {
  const guest = user ?? (await newUser("Guest"));
  await befriend(owner, guest);
  expect(await invite(owner, householdId, guest.id, crypto.randomUUID())).toBe("invited");
  const row = await getPrisma().householdInvite.findFirstOrThrow({
    where: { householdId, recipientId: guest.id },
  });
  return { guest, inviteId: row.id };
}

export const shelfOf = (user: TestUser, householdId: string) => ({ userId: user.id, householdId });

export async function sharedList(user: TestUser, householdId: string, name = "Shared") {
  const result = await createList(shelfOf(user, householdId), crypto.randomUUID(), name);
  if ("error" in result) throw new Error(result.error);
  return result.id;
}

export const memberIds = async (householdId: string) =>
  (await getPrisma().householdMember.findMany({ where: { householdId }, orderBy: { seq: "asc" } })).map(
    (row) => row.userId,
  );

export const invitesOf = (householdId: string) =>
  getPrisma().householdInvite.findMany({ where: { householdId } });

/** Rules that must hold whatever ran at the same time, for these households. */
export async function expectSound(...householdIds: string[]) {
  for (const id of householdIds) {
    const household = await getPrisma().household.findUnique({
      where: { id },
      include: { members: { orderBy: { seq: "asc" } }, invites: true },
    });
    if (!household) continue;
    expect(household.members.length, "a household with no members").toBeGreaterThan(0);
    expect(household.members.length).toBeLessThanOrEqual(10);
    for (const row of household.invites) {
      expect(household.members.map((m) => m.userId), "invitation from a non-member").toContain(row.senderId);
      expect(household.members.map((m) => m.userId), "invitation to a member").not.toContain(row.recipientId);
      const [userAId, userBId] = [row.senderId, row.recipientId].sort();
      expect(
        await getPrisma().contact.count({ where: { userAId, userBId } }),
        "invitation between people who are not contacts",
      ).toBe(1);
    }
  }
}
