import { NextRequest } from "next/server";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { GET, POST } from "@/app/api/household/route";
import { startSession } from "@/auth/session";
import { blockContact, removeContact } from "@/contacts/contacts";
import { householdAction, householdListAction } from "@/household/actions";
import {
  acceptInvite,
  cancelInvite,
  declineInvite,
  householdOf,
  householdOverview,
  householdSummary,
  invite,
  leaveHousehold,
  removeMember,
} from "@/household/household";
import { getPrisma } from "@/lib/prisma";
import { createListAction, listAction } from "@/lists/actions";
import {
  addItem,
  clearBought,
  deleteList,
  getHouseholdList,
  getList,
  listLists,
  markHouseholdItem,
  renameList,
} from "@/lists/lists";

import { fakeRequest } from "./auth-helpers";
import { newUser, type TestUser } from "./contacts-helpers";
import { create, home, invited, invitesOf, memberIds, sharedList, shelfOf } from "./household-helpers";
import { itemCount, newList, thing } from "./lists-helpers";
import { befriend, rowsBetween, send } from "./sending-helpers";
import { resetSharedClient } from "./test-database";

let request = fakeRequest();
const revalidated: string[] = [];
vi.mock("next/headers", () => ({
  cookies: async () => request.cookies,
  headers: async () => request.headers,
}));
vi.mock("next/cache", () => ({ revalidatePath: (path: string) => void revalidated.push(path) }));

beforeEach(() => {
  request = fakeRequest();
  revalidated.length = 0;
});
afterAll(resetSharedClient);

async function signedIn(user: TestUser | null) {
  request = fakeRequest();
  if (user) await startSession(user.id);
}
const formData = (fields: Record<string, string | string[]>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) {
    for (const one of [value].flat()) data.append(name, one);
  }
  return data;
};
/** The done or error of an action, or where it redirected to. */
async function answer(run: () => Promise<{ done?: string; error?: string }>) {
  try {
    const state = await run();
    return state.done ?? state.error;
  } catch (thrown) {
    return (thrown as { digest: string }).digest.split(";")[2];
  }
}
const press = async (user: TestUser | null, fields: Record<string, string>) => {
  await signedIn(user);
  return answer(() => householdAction({ id: 0, name: "" }, formData(fields)));
};
const listPress = async (user: TestUser | null, fields: Record<string, string | string[]>) => {
  await signedIn(user);
  return answer(() => householdListAction({ id: 0 }, formData(fields)));
};
const change = async (user: TestUser | null, fields: Record<string, string>) => {
  await signedIn(user);
  const values = { name: "", quantity: "", unit: "", note: "" };
  return answer(() => listAction({ id: 0, values, key: "" }, formData({ ...values, ...fields })));
};
const get = async (user: TestUser | null, id?: string) => {
  await signedIn(user);
  const url = `http://localhost/api/household${id === undefined ? "" : `?id=${encodeURIComponent(id)}`}`;
  const response = await GET(new NextRequest(url));
  return { status: response.status, body: await response.json() };
};
const post = async (user: TestUser | null, listId: string, itemId: string, mark = "bought") => {
  await signedIn(user);
  const response = await POST(
    new NextRequest("http://localhost/api/household", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ listId, itemId, mark, client: crypto.randomUUID(), seq: 1 }),
    }),
  );
  return { status: response.status, body: await response.json() };
};

/** A household with a list holding one bought item and one plain one. */
async function world() {
  const { owner, members, householdId } = await home(1);
  const member = members[0];
  const listId = await sharedList(owner, householdId, "Secret list");
  const shelf = shelfOf(owner, householdId);
  await addItem(shelf, listId, crypto.randomUUID(), thing("Bought one"));
  await addItem(shelf, listId, crypto.randomUUID(), thing("Plain one"));
  const [bought, plain] = (await getHouseholdList(owner.id, listId))!.items;
  await markHouseholdItem(shelf, listId, bought.id, "bought");
  const { guest, inviteId } = await invited(owner, householdId);
  const former = await newUser("Former");
  await getPrisma().householdMember.create({ data: { userId: former.id, householdId } });
  await removeMember(owner.id, householdId, former.id);
  const stranger = await newUser("Stranger");
  return { owner, member, householdId, listId, bought, plain, guest, inviteId, former, stranger };
}

const snapshot = async (householdId: string) =>
  getPrisma().household.findUnique({
    where: { id: householdId },
    include: {
      members: { orderBy: { seq: "asc" } },
      invites: { orderBy: { id: "asc" } },
      lists: { orderBy: { id: "asc" }, include: { items: { orderBy: { id: "asc" } } } },
    },
  });

describe("creating and membership", () => {
  it("makes the creator the owner, and the next earliest member after them", async () => {
    const { owner, members, householdId } = await home(2);
    const overview = async (user: TestUser) => (await householdOverview(user.id)).household!;
    expect((await overview(owner)).isOwner).toBe(true);
    expect((await overview(members[0])).isOwner).toBe(false);
    expect(await leaveHousehold(owner.id, householdId, false)).toBe("left");
    expect((await overview(members[0])).isOwner).toBe(true);
    expect((await overview(members[1])).isOwner).toBe(false);
  });

  it("allows one household per user, and validates the name", async () => {
    const user = await newUser();
    expect(await press(user, { intent: "create", name: "   " })).toBe("nameRequired");
    expect(await press(user, { intent: "create", name: "x".repeat(61) })).toBe("nameTooLong");
    expect(await householdOf(user.id)).toBeNull();
    expect(await press(user, { intent: "create", name: "First", key: crypto.randomUUID() })).toBe("created");
    expect(await press(user, { intent: "create", name: "Second", key: crypto.randomUUID() })).toBe("inHousehold");
    expect((await householdOverview(user.id)).household!.name).toBe("First");
  });

  it("makes a new household when a form key is sent again after leaving", async () => {
    const user = await newUser();
    const key = crypto.randomUUID();
    await press(user, { intent: "create", name: "Home", key });
    const first = (await householdOf(user.id))!;
    await leaveHousehold(user.id, first, true);
    expect(await press(user, { intent: "create", name: "Home", key })).toBe("created");
    expect(await householdOf(user.id)).not.toBeNull();
  });
});

describe("invitations", () => {
  it("go to accepted contacts only, and only from the owner", async () => {
    const { owner, members, householdId } = await home(1);
    const stranger = await newUser();
    const requested = await newUser();
    await getPrisma().contactRequest.create({ data: { senderId: owner.id, phone: requested.phone } });
    for (const id of [stranger.id, requested.id, owner.id, crypto.randomUUID(), "nonsense"]) {
      expect(await invite(owner, householdId, id, crypto.randomUUID()), id).toBe("notContact");
    }
    expect(await invite(owner, householdId, members[0].id, crypto.randomUUID())).toBe("alreadyMember");
    const friend = await newUser();
    await befriend(members[0], friend);
    expect(await invite(members[0], householdId, friend.id, crypto.randomUUID())).toBe("gone");
    expect(await invitesOf(householdId)).toEqual([]);
  });

  it("show the invitee only the household name and who invited, until accepted", async () => {
    const { owner, members, householdId } = await home(1);
    await sharedList(owner, householdId, "Hidden list");
    const { guest, inviteId } = await invited(owner, householdId);
    const seen = await householdOverview(guest.id);
    expect(seen.household).toBeNull();
    expect(seen.invitations).toEqual([{ id: inviteId, householdId, household: "Home", from: "Owner" }]);
    const json = JSON.stringify(seen);
    expect(json).not.toContain("Hidden list");
    for (const other of [owner, ...members]) expect(json).not.toContain(other.phone);
    expect(json).not.toContain(members[0].name);
  });

  it("tell the owner nothing about the invitee being in another household", async () => {
    const free = await home(0);
    const busy = await newUser("Busy");
    const elsewhere = await create(busy, "Theirs");
    const { inviteId } = await invited(free.owner, free.householdId, busy);
    const view = (await householdOverview(free.owner.id)).household!;
    expect(view.invites).toEqual([{ id: inviteId, name: "Busy" }]);
    expect(JSON.stringify(view)).not.toContain(elsewhere);
    expect(JSON.stringify(view)).not.toContain("Theirs");
    expect(await acceptInvite(busy, inviteId, free.householdId)).toBe("inHousehold");
    expect(await invitesOf(free.householdId)).toHaveLength(1);
    await leaveHousehold(busy.id, elsewhere, true);
    expect(await acceptInvite(busy, inviteId, free.householdId)).toBe("accepted");
    expect(await memberIds(free.householdId)).toEqual([free.owner.id, busy.id]);
  });

  it("can be cancelled by the owner and declined by the invitee, and by nobody else", async () => {
    const { owner, members, householdId } = await home(1);
    const one = await invited(owner, householdId);
    const stranger = await newUser();
    expect(await cancelInvite(members[0].id, one.inviteId)).toBe("gone");
    expect(await cancelInvite(one.guest.id, one.inviteId)).toBe("gone");
    expect(await declineInvite(owner.id, one.inviteId)).toBe("gone");
    expect(await declineInvite(stranger.id, one.inviteId)).toBe("gone");
    expect(await acceptInvite(stranger, one.inviteId, householdId)).toBe("gone");
    expect(await invitesOf(householdId)).toHaveLength(1);
    expect(await declineInvite(one.guest.id, one.inviteId)).toBe("declined");
    expect(await acceptInvite(one.guest, one.inviteId, householdId)).toBe("gone");
    const two = await invited(owner, householdId);
    expect(await cancelInvite(owner.id, two.inviteId)).toBe("cancelled");
    expect(await acceptInvite(two.guest, two.inviteId, householdId)).toBe("gone");
  });

  it.each(["remove", "block by the owner", "block by the other"])(
    "are withdrawn when the contact ends by %s, but members stay",
    async (how) => {
      const { owner, members, householdId } = await home(1);
      const { guest, inviteId } = await invited(owner, householdId);
      for (const other of [guest, members[0]]) {
        if (how === "remove") await removeContact(owner, other.id);
        else if (how === "block by the owner") await blockContact(owner, other.id);
        else await blockContact(other, owner.id);
      }
      expect(await invitesOf(householdId)).toEqual([]);
      expect((await householdOverview(guest.id)).invitations).toEqual([]);
      expect(await acceptInvite(guest, inviteId, householdId)).toBe("gone");
      expect(await memberIds(householdId)).toEqual([owner.id, members[0].id]);
    },
  );

  it("are withdrawn when the owner who sent them leaves", async () => {
    const { owner, householdId } = await home(1);
    await invited(owner, householdId);
    await leaveHousehold(owner.id, householdId, false);
    expect(await invitesOf(householdId)).toEqual([]);
  });

  it("answer 'full' at 10 members", async () => {
    const { owner, householdId } = await home(9);
    const guest = await newUser();
    await befriend(owner, guest);
    expect(await invite(owner, householdId, guest.id, crypto.randomUUID())).toBe("full");
  });

  it("count 50 a day even when cancelled, not older ones, and one form once", async () => {
    const { owner, householdId } = await home(0);
    const old = new Date(Date.now() - 25 * 60 * 60_000);
    const log = (count: number, createdAt: Date) =>
      getPrisma().householdInviteLog.createMany({
        data: Array.from({ length: count }, () => ({ id: crypto.randomUUID(), senderId: owner.id, createdAt })),
      });
    await log(60, old);
    await log(49, new Date());
    const guest = await newUser();
    await befriend(owner, guest);
    const key = crypto.randomUUID();
    expect(await invite(owner, householdId, guest.id, key)).toBe("invited");
    const [{ id }] = await invitesOf(householdId);
    await cancelInvite(owner.id, id);
    // The same form again does not bring a cancelled invitation back.
    expect(await invite(owner, householdId, guest.id, key)).toBe("invited");
    expect(await invitesOf(householdId)).toEqual([]);
    expect(await invite(owner, householdId, guest.id, crypto.randomUUID())).toBe("dailyLimit");
  });
});

describe("privacy", () => {
  it("never answers a member with another member's phone number", async () => {
    const { owner, members, householdId } = await home(2);
    const listId = await sharedList(owner, householdId);
    await invited(owner, householdId);
    for (const user of [owner, ...members]) {
      const json = JSON.stringify([
        await householdOverview(user.id),
        await get(user),
        await get(user, listId),
        await getHouseholdList(user.id, listId),
      ]);
      for (const other of [owner, ...members]) expect(json, `${user.name} sees ${other.name}`).not.toContain(other.phone);
    }
    // Only the owner gets who is invited.
    expect((await householdOverview(members[0].id)).household!.invites).toEqual([]);
    expect((await householdOverview(members[0].id)).household!.contacts).toEqual([]);
  });
});

describe("leaving and removing", () => {
  it("lets only the owner remove, and not themselves", async () => {
    const { owner, members, householdId } = await home(2);
    const other = await home(0);
    expect(await removeMember(members[0].id, householdId, members[1].id)).toBe("gone");
    expect(await removeMember(members[0].id, householdId, owner.id)).toBe("gone");
    expect(await removeMember(owner.id, householdId, owner.id)).toBe("gone");
    expect(await removeMember(owner.id, householdId, other.owner.id)).toBe("gone");
    expect(await removeMember(owner.id, other.householdId, other.owner.id)).toBe("gone");
    expect(await memberIds(householdId)).toHaveLength(3);
    expect(await memberIds(other.householdId)).toHaveLength(1);
    expect(await removeMember(owner.id, householdId, members[0].id)).toBe("removed");
    expect(await householdOf(members[0].id)).toBeNull();
  });

  it("asks the last member again unless the warning said so, then deletes everything", async () => {
    const { owner, householdId } = await home(0);
    const listId = await sharedList(owner, householdId);
    await addItem(shelfOf(owner, householdId), listId, crypto.randomUUID(), thing());
    const { guest } = await invited(owner, householdId);
    const own = await newList(owner.id, "Own");
    expect(await press(owner, { intent: "leave", household: householdId, last: "" })).toBe("lastMember");
    expect(await itemCount(listId)).toBe(1);
    expect(await press(owner, { intent: "leave", household: householdId, last: "1" })).toBe("left");
    expect(await snapshot(householdId)).toBeNull();
    expect(await itemCount(listId)).toBe(0);
    expect((await householdOverview(guest.id)).invitations).toEqual([]);
    expect(await getList(owner.id, own)).not.toBeNull();
  });
});

describe("shared lists", () => {
  it("can be changed in every way by every member", async () => {
    const { member, householdId, listId, plain } = await world();
    const scope = { listId, household: householdId };
    expect(await change(member, { ...scope, intent: "rename", name: "New name" })).toBe("renamed");
    expect(await change(member, { ...scope, intent: "add", name: "Eggs", key: crypto.randomUUID() })).toBe("added");
    expect(await change(member, { ...scope, intent: "edit", itemId: plain.id, name: "Edited" })).toBe("saved");
    expect((await post(member, listId, plain.id)).body.result).toHaveProperty("version");
    expect(await change(member, { ...scope, intent: "remove", itemId: plain.id })).toBe("removed");
    expect(await change(member, { ...scope, intent: "edit", itemId: plain.id, name: "Again" })).toBe("itemGone");
    expect((await post(member, listId, plain.id)).body.result).toBe("itemGone");
    await signedIn(member);
    await expect(createListAction({ id: 0, name: "", key: "" }, formData({ household: householdId, name: "Made", key: crypto.randomUUID() }))).rejects.toMatchObject({
      digest: expect.stringContaining(";/household/lists/"),
    });
    expect(await change(member, { ...scope, intent: "deleteList" })).toBe("/household");
    expect((await listLists(shelfOf(member, householdId))).map((l) => l.name)).toEqual(["Made"]);
  });

  it("clears only what was seen as bought and is still bought", async () => {
    const { owner, member, householdId, listId, bought, plain } = await world();
    const shelf = shelfOf(member, householdId);
    await addItem(shelf, listId, crypto.randomUUID(), thing("Unmarked again"));
    await addItem(shelf, listId, crypto.randomUUID(), thing("Bought later"));
    const items = (await getHouseholdList(owner.id, listId))!.items;
    const [again, later] = items.slice(2);
    await markHouseholdItem(shelf, listId, later.id, "bought");
    // Seen: bought, plain (never bought) and one that was unmarked since.
    expect(await clearBought(shelf, listId, [bought.id, plain.id, again.id, "nonsense", crypto.randomUUID()])).toBe("cleared");
    expect((await getHouseholdList(owner.id, listId))!.items.map((i) => i.name)).toEqual([
      "Plain one", "Unmarked again", "Bought later",
    ]);
    expect(await listPress(member, { intent: "clear", listId, itemId: [] })).toBe("cleared");
    expect(await itemCount(listId)).toBe(3);
  });

  it("keeps a member's own lists private and apart", async () => {
    const { owner, member, householdId, listId } = await world();
    const own = await newList(member.id, "Diary");
    expect(await getList(owner.id, own)).toBeNull();
    expect(await getHouseholdList(owner.id, own)).toBeNull();
    expect(await renameList(shelfOf(owner, householdId), own, "x")).toBe("listGone");
    expect(await deleteList(shelfOf(owner, householdId), own)).toBe("listGone");
    expect(JSON.stringify(await householdOverview(owner.id))).not.toContain("Diary");
    // Nor is a household list one of anybody's own.
    expect(await getList(owner.id, listId)).toBeNull();
    expect(await renameList(owner.id, listId, "x")).toBe("listGone");
    expect(await change(member, { intent: "deleteList", listId })).toBe("listGone");
    await leaveHousehold(member.id, householdId, false);
    expect((await getList(member.id, own))!.name).toBe("Diary");
  });

  it("is sent as a copy, by members only", async () => {
    const { member, householdId, listId, plain, stranger, former, guest, owner } = await world();
    const friend = await newUser("Friend");
    for (const user of [member, stranger, former, guest]) await befriend(user, friend);
    for (const user of [stranger, former, guest]) expect(await send(user, listId, [friend])).toBe("listGone");
    expect(await send(member, listId, [friend])).toBe("sent");
    const [copy] = await rowsBetween(member.id, friend.id);
    await renameList(shelfOf(owner, householdId), listId, "Changed");
    await change(owner, { listId, household: householdId, intent: "remove", itemId: plain.id });
    await leaveHousehold(member.id, householdId, false);
    expect((await getPrisma().sentList.findUnique({ where: { id: copy.id } }))!.name).toBe("Secret list");
    expect(await getPrisma().sentItem.count({ where: { sentListId: copy.id } })).toBe(2);
  });
});

describe("access", () => {
  it("refuses the signed-out everywhere", async () => {
    const { owner, householdId, listId, plain } = await world();
    const before = await snapshot(householdId);
    for (const intent of ["create", "invite", "cancel", "accept", "decline", "leave", "remove"]) {
      expect(await press(null, { intent, household: householdId, id: owner.id, name: "x" }), intent).toMatch(/^\/sign-in/);
    }
    for (const intent of ["clear", "mark"]) {
      expect(await listPress(null, { intent, listId, itemId: plain.id, mark: "bought" }), intent).toMatch(/^\/sign-in/);
    }
    for (const intent of ["rename", "add", "edit", "remove", "deleteList"]) {
      expect(await change(null, { intent, listId, household: householdId, itemId: plain.id, name: "x" }), intent).toMatch(/^\/sign-in/);
    }
    await signedIn(null);
    await expect(createListAction({ id: 0, name: "", key: "" }, formData({ household: householdId, name: "x" }))).rejects.toMatchObject({ digest: expect.stringContaining("/sign-in") });
    expect((await get(null)).status).toBe(401);
    expect((await get(null, listId)).status).toBe(401);
    expect((await post(null, listId, plain.id)).status).toBe(401);
    expect(await snapshot(householdId)).toEqual(before);
  });

  it.each(["stranger", "former", "guest"] as const)("gives a %s nothing, by any action or address", async (who) => {
    const w = await world();
    const user = w[who];
    const before = await snapshot(w.householdId);
    const scope = { household: w.householdId, listId: w.listId, itemId: w.plain.id };
    for (const intent of ["rename", "add", "edit", "remove", "deleteList"]) {
      expect(await change(user, { ...scope, intent, name: "x", key: crypto.randomUUID() }), intent).toBe("listGone");
    }
    // Without saying it is a household list.
    for (const intent of ["rename", "add", "edit", "remove", "deleteList"]) {
      expect(await change(user, { intent, listId: w.listId, itemId: w.plain.id, name: "x" }), intent).toBe("listGone");
    }
    expect(await listPress(user, { ...scope, intent: "clear", itemId: w.bought.id })).toBe("listGone");
    expect(await listPress(user, { ...scope, intent: "mark", mark: "bought" })).toBe("listGone");
    await signedIn(user);
    expect(await createListAction({ id: 0, name: "", key: "" }, formData({ household: w.householdId, name: "x" }))).toMatchObject({ error: "householdGone" });
    expect(await press(user, { intent: "invite", household: w.householdId, id: w.stranger.id })).toMatch(/notContact|notFound/);
    expect(await press(user, { intent: "remove", household: w.householdId, id: w.member.id })).toBe("notFound");
    expect(await press(user, { intent: "cancel", id: w.inviteId })).toBe("notFound");
    if (who !== "guest") {
      expect(await press(user, { intent: "accept", id: w.inviteId, household: w.householdId })).toBe("notFound");
      expect(await press(user, { intent: "decline", id: w.inviteId })).toBe("notFound");
    }
    // Leaving what one is not in changes nothing.
    expect(await press(user, { intent: "leave", household: w.householdId, last: "1" })).toBe("left");

    expect((await get(user, w.listId)).body).toEqual({ list: null });
    expect((await get(user)).body).toEqual({ stamp: (await householdOverview(user.id)).stamp });
    expect((await post(user, w.listId, w.plain.id)).body).toEqual({ result: "gone" });
    expect(await getHouseholdList(user.id, w.listId)).toBeNull();
    expect(await snapshot(w.householdId)).toEqual(before);
  });

  it("gives a member of another household nothing either", async () => {
    const w = await world();
    const other = await home(0);
    const before = await snapshot(w.householdId);
    const user = other.owner;
    for (const household of [w.householdId, other.householdId]) {
      expect(await change(user, { household, listId: w.listId, intent: "deleteList" })).toBe("listGone");
    }
    expect(await listPress(user, { intent: "clear", listId: w.listId, itemId: w.bought.id })).toBe("listGone");
    expect((await post(user, w.listId, w.plain.id)).body).toEqual({ result: "gone" });
    expect((await get(user, w.listId)).body).toEqual({ list: null });
    expect(await snapshot(w.householdId)).toEqual(before);
  });

  it("answers foreign, unknown and malformed IDs identically", async () => {
    const w = await world();
    const mine = await home(0);
    const user = mine.owner;
    const ids = (foreign: string) => [foreign, crypto.randomUUID(), "nonsense", ""];
    for (const id of ids(w.inviteId)) {
      for (const intent of ["cancel", "accept", "decline"]) {
        expect(await press(user, { intent, id, household: w.householdId }), `${intent} ${id}`).toBe("notFound");
      }
    }
    for (const id of ids(w.member.id)) {
      expect(await press(user, { intent: "remove", household: mine.householdId, id }), id).toBe("notFound");
    }
    for (const id of ids(w.householdId)) {
      expect(await press(user, { intent: "remove", household: id, id: w.member.id }), id).toBe("notFound");
      expect(await press(user, { intent: "invite", household: id, id: w.member.id }), id).toMatch(/^(notContact|notFound)$/);
      expect(await press(user, { intent: "leave", household: id }), id).toBe("left");
    }
    for (const listId of ids(w.listId)) {
      expect((await get(user, listId)).body, listId).toEqual({ list: null });
      expect((await post(user, listId, w.plain.id)).body, listId).toEqual({ result: "gone" });
      expect(await listPress(user, { intent: "clear", listId }), listId).toBe("listGone");
      expect(await change(user, { intent: "deleteList", listId, household: mine.householdId }), listId).toBe("listGone");
    }
    const own = await sharedList(user, mine.householdId);
    for (const itemId of ids(w.plain.id)) {
      // A malformed item ID is answered like an unknown one: the item is gone.
      expect((await post(user, own, itemId)).body.result, itemId).toBe("itemGone");
      expect(await change(user, { intent: "remove", listId: own, household: mine.householdId, itemId }), itemId).toBe("itemGone");
    }
    for (const intent of ["", "__proto__", "toString"]) {
      expect(await press(user, { intent }), intent).toBe("notFound");
    }
    expect(await memberIds(w.householdId)).toHaveLength(2);
    expect(await invitesOf(w.householdId)).toHaveLength(1);
  });

  it("says the same about a real and an unknown user to someone inviting into a household they do not own", async () => {
    const { owner, member, householdId, stranger } = await world();
    const mine = await home(0);
    const real = await newUser("Real");
    const before = await snapshot(householdId);
    // Their contact, so that only the household stands in the way.
    for (const caller of [member, stranger, mine.owner]) await befriend(caller, real);
    for (const caller of [member, stranger, mine.owner]) {
      for (const household of [householdId, crypto.randomUUID()]) {
        const answers = [];
        for (const id of [real.id, owner.id === caller.id ? member.id : owner.id, crypto.randomUUID()]) {
          answers.push(await press(caller, { intent: "invite", household, id, key: crypto.randomUUID() }));
        }
        expect(answers, `${caller.name} into ${household}`).toEqual(["notFound", "notFound", "notFound"]);
      }
    }
    expect(await snapshot(householdId)).toEqual(before);
  });

  it("answers accepting a malformed invitation ID like an unknown one, also with a forged household", async () => {
    const w = await world();
    const mine = await home(0);
    const before = [await snapshot(w.householdId), await snapshot(mine.householdId)];
    for (const household of [mine.householdId, w.householdId, crypto.randomUUID(), "nonsense", ""]) {
      const unknown = await press(mine.owner, { intent: "accept", id: crypto.randomUUID(), household });
      // Naming one's own household looks like accepting twice, and changes nothing.
      expect(unknown, household).toBe(household === mine.householdId ? "accepted" : "notFound");
      for (const id of ["nonsense", "", "__proto__", `${w.inviteId}x`, w.inviteId]) {
        expect(await press(mine.owner, { intent: "accept", id, household }), `${id} ${household}`).toBe(unknown);
      }
    }
    expect([await snapshot(w.householdId), await snapshot(mine.householdId)]).toEqual(before);
  });

  it("says joined again when an invitation is accepted twice", async () => {
    const { owner, householdId } = await home(0);
    const { guest, inviteId } = await invited(owner, householdId);
    const fields = { intent: "accept", id: inviteId, household: householdId };
    expect(await press(guest, fields)).toBe("accepted");
    expect(await press(guest, fields)).toBe("accepted");
    expect(await memberIds(householdId)).toEqual([owner.id, guest.id]);
  });

  it("keeps the invitation when accepting fails because of another household", async () => {
    const { owner, householdId } = await home(0);
    const { guest, inviteId } = await invited(owner, householdId);
    const elsewhere = await create(guest, "Theirs");
    expect(await press(guest, { intent: "accept", id: inviteId, household: householdId })).toBe("inHousehold");
    expect((await invitesOf(householdId)).map((row) => row.id)).toEqual([inviteId]);
    expect((await householdOverview(guest.id)).invitations.map((row) => row.id)).toEqual([inviteId]);
    expect(await householdOf(guest.id)).toBe(elsewhere);
    expect(await memberIds(householdId)).toEqual([owner.id]);
  });

  it("checks what a mark request holds", async () => {
    const { owner, listId, plain } = await world();
    await signedIn(owner);
    const send = (body: string, type = "application/json") =>
      POST(new NextRequest("http://localhost/api/household", { method: "POST", headers: { "content-type": type }, body }));
    expect((await send("{}", "text/plain")).status).toBe(415);
    expect((await send("not json")).status).toBe(400);
    expect((await send("x".repeat(3000))).status).toBe(413);
    expect((await send(JSON.stringify({ listId, itemId: plain.id, mark: "stolen", client: crypto.randomUUID(), seq: 1 }))).status).toBe(400);
  });
});

describe("the household in short, for New list and Profile", () => {
  it("gives the user's own household by name and size, or null", async () => {
    const me = await newUser();
    expect(await householdSummary(me.id)).toBeNull();
    const { owner, members, householdId } = await home(2);
    for (const user of [owner, ...members]) {
      expect(await householdSummary(user.id)).toEqual({ id: householdId, name: "Home", members: 3 });
    }
    // An invitation does not make someone a member.
    await invited(owner, householdId, me);
    expect(await householdSummary(me.id)).toBeNull();
  });
});
