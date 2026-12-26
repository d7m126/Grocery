// Each race runs several times against the real database. A deadlock or any
// other database error rejects, and so fails the test.
import { Client } from "pg";
import { afterAll, describe, expect, it, vi } from "vitest";

import { acceptRequest, addContact, blockContact, contactsOverview, removeContact } from "@/contacts/contacts";
import {
  acceptInvite,
  cancelInvite,
  createHousehold,
  declineInvite,
  householdOf,
  invite,
  leaveHousehold,
  removeMember,
} from "@/household/household";
import { getPrisma } from "@/lib/prisma";
import {
  addItem,
  clearBought,
  createList,
  deleteList,
  markHouseholdItem,
  removeItem,
  renameList,
  updateItem,
} from "@/lists/lists";
import { acceptList } from "@/sending/sent";

import { newUser } from "./contacts-helpers";
import {
  create,
  expectSound,
  home,
  invited,
  invitesOf,
  join,
  memberIds,
  sharedList,
  shelfOf,
} from "./household-helpers";
import { fillItems, fillLists, itemCount, thing } from "./lists-helpers";
import { befriend, listWith, rowsBetween, send } from "./sending-helpers";
import { requireTestDatabaseUrl, resetSharedClient } from "./test-database";

afterAll(resetSharedClient);

const ROUNDS = 8;

async function rounds(work: (round: number) => Promise<void>, count = ROUNDS) {
  for (let round = 0; round < count; round++) await work(round);
}
/** Alternates which of two starts first, and by how much. */
async function both<A, B>(round: number, a: () => Promise<A>, b: () => Promise<B>): Promise<[A, B]> {
  const later = async <T>(work: () => Promise<T>) => {
    await new Promise((done) => setTimeout(done, round % 4));
    return work();
  };
  if (round % 2) {
    const second = b();
    return Promise.all([later(a), second]);
  }
  const first = a();
  return Promise.all([first, later(b)]);
}
const householdsOf = async (userId: string) =>
  getPrisma().householdMember.count({ where: { userId } });
const exists = async (id: string) => (await getPrisma().household.count({ where: { id } })) === 1;

describe("joining", () => {
  it("lets parallel accepts fill the household to 10 and no further", async () => {
    await rounds(async () => {
      const { owner, householdId } = await home(7);
      const guests = [];
      for (let i = 0; i < 5; i++) guests.push(await invited(owner, householdId));
      const results = await Promise.all(
        guests.map(({ guest, inviteId }) => acceptInvite(guest, inviteId, householdId)),
      );
      expect(results.sort()).toEqual(["accepted", "accepted", "full", "full", "full"]);
      expect(await memberIds(householdId)).toHaveLength(10);
      expect(await invitesOf(householdId)).toHaveLength(3);
      await expectSound(householdId);
    }, 4);
  });

  it("puts one user in only one of two households that they accept at once", async () => {
    await rounds(async (round) => {
      const one = await home(0);
      const two = await home(0);
      const guest = await newUser("Guest");
      const a = await invited(one.owner, one.householdId, guest);
      const b = await invited(two.owner, two.householdId, guest);
      const results = await both(
        round,
        () => acceptInvite(guest, a.inviteId, one.householdId),
        () => acceptInvite(guest, b.inviteId, two.householdId),
      );
      expect([...results].sort()).toEqual(["accepted", "inHousehold"]);
      expect(await householdsOf(guest.id)).toBe(1);
      expect(await householdOf(guest.id)).toBe(results[0] === "accepted" ? one.householdId : two.householdId);
    });
  });

  it("answers the same invitation accepted twice at once the same way", async () => {
    await rounds(async () => {
      const { owner, householdId } = await home(0);
      const { guest, inviteId } = await invited(owner, householdId);
      const results = await Promise.all([1, 2, 3].map(() => acceptInvite(guest, inviteId, householdId)));
      expect(results).toEqual(["accepted", "accepted", "accepted"]);
      expect(await memberIds(householdId)).toEqual([owner.id, guest.id]);
    });
  });

  it("keeps the invitation when another household is joined in the middle of accepting", async () => {
    const { owner, householdId } = await home(0);
    const { guest, inviteId } = await invited(owner, householdId);
    const other = crypto.randomUUID();
    const client = new Client({ connectionString: requireTestDatabaseUrl() });
    await client.connect();
    try {
      // Not committed: accepting does not see it until it writes the membership.
      await client.query("BEGIN");
      await client.query('INSERT INTO "Household" (id, name) VALUES ($1, $2)', [other, "Elsewhere"]);
      await client.query('INSERT INTO "HouseholdMember" ("userId", "householdId") VALUES ($1, $2)', [guest.id, other]);
      const accepting = acceptInvite(guest, inviteId, householdId);
      await vi.waitFor(async () => {
        const [{ count }] = await getPrisma().$queryRaw<{ count: bigint }[]>`
          SELECT count(*) FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%INSERT%HouseholdMember%'`;
        expect(Number(count)).toBe(1);
      }, { timeout: 5_000 });
      await client.query("COMMIT");
      expect(await accepting).toBe("inHousehold");
    } finally {
      await client.end();
    }
    expect((await invitesOf(householdId)).map((row) => row.id)).toEqual([inviteId]);
    expect(await householdOf(guest.id)).toBe(other);
    expect(await memberIds(householdId)).toEqual([owner.id]);
  });

  it("either accepts or cancels", async () => {
    await rounds(async (round) => {
      const { owner, householdId } = await home(0);
      const { guest, inviteId } = await invited(owner, householdId);
      const [accepted, cancelled] = await both(
        round,
        () => acceptInvite(guest, inviteId, householdId),
        () => cancelInvite(owner.id, inviteId),
      );
      expect([accepted, cancelled]).toEqual(
        accepted === "accepted" ? ["accepted", "gone"] : ["gone", "cancelled"],
      );
      expect(await householdsOf(guest.id)).toBe(accepted === "accepted" ? 1 : 0);
      expect(await invitesOf(householdId)).toEqual([]);
    }, 16);
  });

  it("either accepts or declines, never telling a new member that they declined", async () => {
    await rounds(async (round) => {
      const { owner, householdId } = await home(0);
      const { guest, inviteId } = await invited(owner, householdId);
      const [accepted, declined] = await both(
        round,
        () => acceptInvite(guest, inviteId, householdId),
        () => declineInvite(guest.id, inviteId),
      );
      const member = (await householdsOf(guest.id)) === 1;
      expect({ round, accepted, declined, member }).toEqual(
        member
          ? { round, accepted: "accepted", declined: "gone", member }
          : { round, accepted: "gone", declined: "declined", member },
      );
    }, 40);
  });

  it.each(["remove", "block"] as const)("copes with the contact ending by %s while accepting", async (how) => {
    await rounds(async (round) => {
      const { owner, householdId } = await home(0);
      const { guest, inviteId } = await invited(owner, householdId);
      const end = () =>
        how === "remove" ? removeContact(owner, guest.id) : blockContact(guest, owner.id);
      const [accepted] = await both(round, () => acceptInvite(guest, inviteId, householdId), end);
      expect(["accepted", "gone"]).toContain(accepted);
      expect(await householdsOf(guest.id)).toBe(accepted === "accepted" ? 1 : 0);
      expect(await invitesOf(householdId)).toEqual([]);
      await expectSound(householdId);
    });
  });

  it("leaves no empty household when creating and accepting at once", async () => {
    await rounds(async (round) => {
      const { owner, householdId } = await home(0);
      const { guest, inviteId } = await invited(owner, householdId);
      const name = `Mine ${crypto.randomUUID()}`;
      const [created, accepted] = await both(
        round,
        () => createHousehold(guest.id, crypto.randomUUID(), name),
        () => acceptInvite(guest, inviteId, householdId),
      );
      expect([created, accepted]).toEqual(
        created === "created" ? ["created", "inHousehold"] : ["inHousehold", "accepted"],
      );
      expect(await householdsOf(guest.id)).toBe(1);
      expect(await getPrisma().household.count({ where: { name } })).toBe(created === "created" ? 1 : 0);
    }, 16);
  });

  it("makes one household of a form sent several times at once", async () => {
    await rounds(async () => {
      const user = await newUser();
      const key = crypto.randomUUID();
      const name = `Twice ${key}`;
      const results = await Promise.all([1, 2, 3, 4].map(() => createHousehold(user.id, key, name)));
      expect(results).toEqual(["created", "created", "created", "created"]);
      expect(await getPrisma().household.count({ where: { name } })).toBe(1);
    });
  });
});

describe("inviting in parallel", () => {
  it("invites once when the same person is invited several times at once", async () => {
    await rounds(async () => {
      const { owner, householdId } = await home(0);
      const guest = await newUser();
      await befriend(owner, guest);
      const results = await Promise.all(
        [1, 2, 3, 4].map(() => invite(owner, householdId, guest.id, crypto.randomUUID())),
      );
      expect(new Set(results)).toEqual(new Set(["invited"]));
      expect(await invitesOf(householdId)).toHaveLength(1);
      expect(await getPrisma().householdInviteLog.count({ where: { senderId: owner.id } })).toBe(1);
    });
  });

  it("holds the limits of 20 waiting and 50 a day", async () => {
    await rounds(async () => {
      const { owner, householdId } = await home(0);
      for (let i = 0; i < 18; i++) await invited(owner, householdId);
      const guests = [];
      for (let i = 0; i < 6; i++) {
        const guest = await newUser();
        await befriend(owner, guest);
        guests.push(guest);
      }
      const results = await Promise.all(
        guests.map((guest) => invite(owner, householdId, guest.id, crypto.randomUUID())),
      );
      expect(results.filter((r) => r === "invited")).toHaveLength(2);
      expect(results.filter((r) => r === "waitingLimit")).toHaveLength(4);

      await getPrisma().householdInvite.deleteMany({ where: { householdId } });
      await getPrisma().householdInviteLog.createMany({
        data: Array.from({ length: 27 }, () => ({
          id: crypto.randomUUID(),
          senderId: owner.id,
          createdAt: new Date(),
        })),
      });
      // 20 logged by inviting and 27 written: 3 are left today.
      const rest = await Promise.all(
        guests.map((guest) => invite(owner, householdId, guest.id, crypto.randomUUID())),
      );
      // People with a waiting invitation were deleted above, so all six are new.
      expect(rest.filter((r) => r === "invited")).toHaveLength(3);
      expect(rest.filter((r) => r === "dailyLimit")).toHaveLength(3);
      expect(await getPrisma().householdInviteLog.count({ where: { senderId: owner.id } })).toBe(50);
    }, 2);
  });

  it("leaves no invitation behind from an owner who leaves while inviting", async () => {
    await rounds(async (round) => {
      const { owner, members, householdId } = await home(1);
      const guest = await newUser();
      await befriend(owner, guest);
      const [sent, left] = await both(
        round,
        () => invite(owner, householdId, guest.id, crypto.randomUUID()),
        () => leaveHousehold(owner.id, householdId, false),
      );
      expect(left).toBe("left");
      expect(["invited", "gone"]).toContain(sent);
      expect(await invitesOf(householdId)).toEqual([]);
      expect(await memberIds(householdId)).toEqual([members[0].id]);
    });
  });
});

describe("leaving and removing", () => {
  it("copes with a member leaving while being removed", async () => {
    await rounds(async (round) => {
      const { owner, members, householdId } = await home(1);
      const [left, removed] = await both(
        round,
        () => leaveHousehold(members[0].id, householdId, false),
        () => removeMember(owner.id, householdId, members[0].id),
      );
      expect(left).toBe("left");
      expect(["removed", "gone"]).toContain(removed);
      expect(await memberIds(householdId)).toEqual([owner.id]);
    });
  });

  it("keeps the household when the owner leaves while removing the only other member", async () => {
    await rounds(async (round) => {
      const { owner, members, householdId } = await home(1);
      await sharedList(owner, householdId);
      const [left, removed] = await both(
        round,
        () => leaveHousehold(owner.id, householdId, false),
        () => removeMember(owner.id, householdId, members[0].id),
      );
      // Whoever remains was not warned, so the household stays.
      expect([left, removed]).toEqual(removed === "removed" ? ["lastMember", "removed"] : ["left", "gone"]);
      expect(await memberIds(householdId)).toEqual(removed === "removed" ? [owner.id] : [members[0].id]);
      expect(await getPrisma().groceryList.count({ where: { householdId } })).toBe(1);
    }, 12);
  });

  it.each([
    ["the two last members", 1],
    ["all of four members", 3],
  ])("asks one of %s again when they leave at once", async (_what, others) => {
    await rounds(async () => {
      const { owner, members, householdId } = await home(others);
      await sharedList(owner, householdId);
      const everyone = [owner, ...members];
      const results = await Promise.all(
        everyone.map((user) => leaveHousehold(user.id, householdId, false)),
      );
      expect(results.filter((r) => r === "lastMember")).toHaveLength(1);
      expect(results.filter((r) => r === "left")).toHaveLength(others);
      expect(await memberIds(householdId)).toEqual([everyone[results.indexOf("lastMember")].id]);
      expect(await getPrisma().groceryList.count({ where: { householdId } })).toBe(1);
      // Confirming then deletes everything.
      const stayer = everyone[results.indexOf("lastMember")];
      expect(await leaveHousehold(stayer.id, householdId, true)).toBe("left");
      expect(await exists(householdId)).toBe(false);
      expect(await getPrisma().groceryList.count({ where: { householdId } })).toBe(0);
    });
  });

  it("deletes the household once when the last member confirms twice at once", async () => {
    await rounds(async () => {
      const { owner, householdId } = await home(0);
      await expect(
        Promise.all([1, 2, 3].map(() => leaveHousehold(owner.id, householdId, true))),
      ).resolves.toEqual(["left", "left", "left"]);
      expect(await exists(householdId)).toBe(false);
    });
  });
});

describe("list changes during removal", () => {
  it.each(["removed", "leaving"] as const)("are either done in full or refused when the member is %s", async (how) => {
    await rounds(async (round) => {
      const { owner, members, householdId } = await home(1);
      const them = members[0];
      const shelf = shelfOf(them, householdId);
      const listId = await sharedList(owner, householdId);
      const other = await sharedList(owner, householdId, "Other");
      for (const name of ["edit me", "remove me", "mark me"]) {
        await addItem(shelfOf(owner, householdId), listId, crypto.randomUUID(), thing(name));
      }
      const items = await getPrisma().listItem.findMany({ where: { listId } });
      const item = (name: string) => items.find((row) => row.name === name)!.id;
      const out = () =>
        how === "removed"
          ? removeMember(owner.id, householdId, them.id)
          : leaveHousehold(them.id, householdId, false);

      const writes = [
        () => addItem(shelf, listId, crypto.randomUUID(), thing("added")),
        () => updateItem(shelf, listId, item("edit me"), thing("edited")),
        () => removeItem(shelf, listId, item("remove me")),
        () => markHouseholdItem(shelf, listId, item("mark me"), "bought"),
        () => createList(shelf, crypto.randomUUID(), "theirs"),
        () => renameList(shelf, other, "renamed"),
      ];
      const half = round % writes.length;
      const before = writes.slice(0, half).map((write) => write());
      const gone = out();
      const after = writes.slice(half).map((write) => write());
      const results = await Promise.all([...before, ...after]);
      await gone;

      const [added, edited, removed, marked, made, renamed] = results;
      const now = await getPrisma().listItem.findMany({ where: { listId } });
      const names = now.map((row) => row.name);
      expect(["added", "listGone"]).toContain(added);
      expect(names.includes("added")).toBe(added === "added");
      expect(names.includes("edited")).toBe(edited === "saved");
      expect(names.includes("remove me")).toBe(removed !== "removed");
      expect(now.find((row) => row.name === "mark me")!.mark).toBe(marked === "gone" ? null : "bought");
      const lists = (await getPrisma().groceryList.findMany({ where: { householdId } })).map((l) => l.name);
      expect(lists.includes("theirs")).toBe(typeof made === "object" && "id" in made);
      expect(lists.includes("renamed")).toBe(renamed === "renamed");

      // Nothing at all works afterwards.
      expect(await addItem(shelf, listId, crypto.randomUUID(), thing())).toBe("listGone");
      expect(await clearBought(shelf, listId, items.map((row) => row.id))).toBe("listGone");
      expect(await deleteList(shelf, listId)).toBe("listGone");
      expect(await createList(shelf, crypto.randomUUID(), "late")).toEqual({ error: "householdGone" });
    }, 12);
  });

  it("copes with a list deleted and the household deleted during writes", async () => {
    await rounds(async (round) => {
      const { owner, householdId } = await home(0);
      const shelf = shelfOf(owner, householdId);
      const listId = await sharedList(owner, householdId);
      const [added, left] = await both(
        round,
        () => addItem(shelf, listId, crypto.randomUUID(), thing()),
        () => leaveHousehold(owner.id, householdId, true),
      );
      expect(left).toBe("left");
      expect(["added", "listGone"]).toContain(added);
      expect(await itemCount(listId)).toBe(0);
    });
  });
});

describe("list limits with several members at once", () => {
  it("holds 200 items", async () => {
    await rounds(async () => {
      const { owner, members, householdId } = await home(9);
      const listId = await sharedList(owner, householdId);
      await fillItems(listId, 197);
      const results = await Promise.all(
        [owner, ...members].map((user) =>
          addItem(shelfOf(user, householdId), listId, crypto.randomUUID(), thing()),
        ),
      );
      expect(results.filter((r) => r === "added")).toHaveLength(3);
      expect(results.filter((r) => r === "itemLimit")).toHaveLength(7);
      expect(await itemCount(listId)).toBe(200);
    }, 3);
  });

  it("holds 100 lists", async () => {
    await rounds(async () => {
      const { owner, members, householdId } = await home(9);
      await getPrisma().groceryList.createMany({
        data: Array.from({ length: 97 }, () => ({ id: crypto.randomUUID(), householdId, name: "Filler" })),
      });
      const results = await Promise.all(
        [owner, ...members].map((user) =>
          createList(shelfOf(user, householdId), crypto.randomUUID(), "New"),
        ),
      );
      expect(results.filter((r) => "id" in r)).toHaveLength(3);
      expect(results.filter((r) => "error" in r && r.error === "listLimit")).toHaveLength(7);
      expect(await getPrisma().groceryList.count({ where: { householdId } })).toBe(100);
      // A member's own lists are counted apart.
      await fillLists(owner.id, 99);
      expect(await createList(owner.id, crypto.randomUUID(), "Own")).toHaveProperty("id");
    }, 3);
  });
});

describe("sending a household list", () => {
  it.each(["removed", "leaving"] as const)("either sends the whole copy or nothing when %s meanwhile", async (how) => {
    await rounds(async (round) => {
      const { owner, members, householdId } = await home(1);
      const them = members[0];
      const friend = await newUser();
      await befriend(them, friend);
      const listId = await sharedList(owner, householdId);
      await addItem(shelfOf(owner, householdId), listId, crypto.randomUUID(), thing());
      const [result] = await both(
        round,
        () => send(them, listId, [friend]),
        () =>
          how === "removed"
            ? removeMember(owner.id, householdId, them.id)
            : leaveHousehold(them.id, householdId, false),
      );
      expect(["sent", "listGone"]).toContain(result);
      expect(await rowsBetween(them.id, friend.id)).toHaveLength(result === "sent" ? 1 : 0);
      expect(await send(them, listId, [friend])).toBe("listGone");
    }, 12);
  });

  it("copies the list as it was at one moment while others change it", async () => {
    await rounds(async () => {
      const { owner, members, householdId } = await home(2);
      const friend = await newUser();
      await befriend(owner, friend);
      const listId = await sharedList(owner, householdId);
      for (const name of ["a", "b", "c"]) {
        await addItem(shelfOf(owner, householdId), listId, crypto.randomUUID(), thing(name));
      }
      const [result] = await Promise.all([
        send(owner, listId, [friend]),
        addItem(shelfOf(members[0], householdId), listId, crypto.randomUUID(), thing("d")),
        renameList(shelfOf(members[1], householdId), listId, "Renamed"),
      ]);
      expect(result).toBe("sent");
      const [copy] = await rowsBetween(owner.id, friend.id);
      expect(await getPrisma().sentItem.count({ where: { sentListId: copy.id } })).toBeGreaterThanOrEqual(3);
    });
  });
});

describe("everything at once", () => {
  it("never deadlocks when household, contact, send and accept operations mix", async () => {
    await rounds(async (round) => {
      // A owns a household with B; C and D are invited; all four are contacts of one another.
      const a = await newUser("A");
      const b = await newUser("B");
      const c = await newUser("C");
      const d = await newUser("D");
      for (const [x, y] of [[a, b], [b, c], [b, d], [c, d]]) await befriend(x, y);
      const householdId = await create(a);
      await join(b, householdId);
      // These also make C and D contacts of A.
      const toC = await invited(a, householdId, c);
      const toD = await invited(a, householdId, d);
      const listId = await sharedList(a, householdId);
      await addItem(shelfOf(a, householdId), listId, crypto.randomUUID(), thing());
      const own = await listWith(b);
      await send(c, await listWith(c), [b]);
      const [waiting] = await rowsBetween(c.id, b.id);
      const e = await newUser("E");
      await addContact(e, a.phone);
      const request = (await contactsOverview(a)).incoming[0].id;

      const work: (() => Promise<unknown>)[] = [
        () => acceptInvite(c, toC.inviteId, householdId),
        () => acceptInvite(d, toD.inviteId, householdId),
        () => send(a, listId, [b, c, d]),
        () => send(b, listId, [a, c, d]),
        () => send(b, own, [a]),
        () => send(c, listId, [a, b]),
        () => blockContact(c, a.id),
        () => blockContact(d, b.id),
        () => removeContact(a, b.id),
        () => removeContact(b, c.id),
        () => acceptList(b.id, waiting.id),
        () => acceptRequest(a, request),
        () => leaveHousehold(a.id, householdId, false),
        () => removeMember(a.id, householdId, b.id),
        () => addItem(shelfOf(b, householdId), listId, crypto.randomUUID(), thing()),
        () => invite(a, householdId, b.id, crypto.randomUUID()),
      ];
      // A different order every round.
      const order = work.map((_, i) => work[(i * (2 * round + 1)) % work.length]);
      const results = await Promise.allSettled(order.map((run) => run()));
      expect(
        results.filter((r) => r.status === "rejected").map((r) => String((r as PromiseRejectedResult).reason)),
      ).toEqual([]);
      await expectSound(householdId);
    }, 16);
  });
});
