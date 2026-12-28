// What the Lists page and History are made of.
import { NextRequest } from "next/server";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { waitingCounts } from "@/alerts/counts";
import { GET, POST } from "@/app/api/shopping/route";
import { startSession } from "@/auth/session";
import { blockContact, removeContact } from "@/contacts/contacts";
import { leaveHousehold } from "@/household/household";
import { getPrisma } from "@/lib/prisma";
import { listsOverview } from "@/lists/overview";
import { addItem, clearBought, deleteList, getList, markHouseholdItem, removeItem, renameList } from "@/lists/lists";
import { shopAction } from "@/sending/actions";
import {
  acceptList,
  activeSent,
  cancelList,
  declineList,
  listInbox,
  listSent,
  pastSent,
  removeReceived,
  removeSent,
  viewStamp,
} from "@/sending/sent";
import { finishList, getShopping, markItem, reopenList } from "@/sending/shopping";

import { fakeRequest } from "./auth-helpers";
import { newUser, type TestUser } from "./contacts-helpers";
import { home, join, sharedList, shelfOf } from "./household-helpers";
import { thing } from "./lists-helpers";
import { befriend, listWith, row, rowsBetween, send } from "./sending-helpers";
import { resetSharedClient } from "./test-database";

let request = fakeRequest();
vi.mock("next/headers", () => ({
  cookies: async () => request.cookies,
  headers: async () => request.headers,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

beforeEach(() => {
  request = fakeRequest();
});
afterAll(resetSharedClient);

async function pair() {
  const me = await newUser("Me");
  const them = await newUser("Them");
  await befriend(me, them);
  return { me, them };
}

/** A list of two items sent from one to the other; its ID and its items'. */
async function sent(from: TestUser, to: TestUser, name = "Weekly") {
  const listId = await listWith(from, ["Milk", "Eggs"], name);
  const before = new Set((await rowsBetween(from.id, to.id)).map((r) => r.id));
  expect(await send(from, listId, [to])).toBe("sent");
  const { id } = (await rowsBetween(from.id, to.id)).find((r) => !before.has(r.id))!;
  const items = (await getPrisma().sentItem.findMany({ where: { sentListId: id }, orderBy: { position: "asc" } })).map(
    (item) => item.id,
  );
  return { id, items, listId };
}

const names = (lists: { name: string }[]) => lists.map((list) => list.name).sort();
const sections = async (user: TestUser) => {
  const { received, mine, sent: outgoing, household } = await listsOverview(user.id);
  return { received: names(received), mine: names(mine), sent: names(outgoing), household: names(household) };
};
const nothing = { received: [], mine: [], sent: [], household: [] };
const stamp = async (user: TestUser) => (await listsOverview(user.id)).stamp;

/** Checks that each change gives the Lists pages of these users a new stamp. */
async function changesStamp(users: TestUser[], changes: [string, () => Promise<unknown>][]) {
  for (const [what, change] of changes) {
    const before = await Promise.all(users.map(stamp));
    await change();
    const after = await Promise.all(users.map(stamp));
    after.forEach((value, i) => expect(value, `${what}: ${users[i].name}`).not.toBe(before[i]));
  }
}

describe("the Lists page", () => {
  it("has waiting and unfinished lists on both sides, and leaves out finished and declined ones", async () => {
    const { me, them } = await pair();
    const waiting = await sent(me, them, "waiting");
    const accepted = await sent(me, them, "accepted");
    const finished = await sent(me, them, "finished");
    const declined = await sent(me, them, "declined");
    for (const { id } of [accepted, finished]) await acceptList(them.id, id);
    await finishList(them.id, finished.id, 2);
    await declineList(them.id, declined.id);
    await markItem(them.id, accepted.id, accepted.items[0], "unavailable");

    expect((await sections(them)).received).toEqual(["accepted", "waiting"]);
    expect((await sections(me)).sent).toEqual(["accepted", "waiting"]);
    const mine = await listsOverview(me.id);
    expect(mine.sent.find((l) => l.id === accepted.id)).toMatchObject({ done: 1, total: 2, person: "Them" });
    expect(mine.sent.find((l) => l.id === waiting.id)).toMatchObject({ done: 0, total: 2, status: "waiting" });
    expect(mine.mine).toHaveLength(4);
    const theirs = await listsOverview(them.id);
    expect(theirs.received.find((l) => l.id === accepted.id)).toMatchObject({ done: 1, itemCount: 2, person: "Me" });

    // Reopened lists come back.
    await reopenList(them.id, finished.id);
    expect((await sections(them)).received).toContain("finished");
    expect((await sections(me)).sent).toContain("finished");
  });

  it("puts finished and declined lists, and only those, in History, newest first", async () => {
    const { me, them } = await pair();
    const made = [];
    for (const name of ["a", "b", "c", "d"]) made.push(await sent(me, them, name));
    for (const [day, { id }] of made.entries()) {
      await getPrisma().sentList.update({ where: { id }, data: { createdAt: new Date(Date.UTC(2026, 0, day + 1)) } });
    }
    const [a, b, c] = made;
    await declineList(them.id, c.id);
    await acceptList(them.id, a.id);
    await finishList(them.id, a.id, 2);
    await acceptList(them.id, b.id);

    for (const past of [await listInbox(them.id, pastSent), await listSent(me.id, pastSent)]) {
      expect(names(past)).toEqual(["a", "c"]);
    }
    expect((await listSent(me.id, pastSent)).map((l) => l.name)).toEqual(["c", "a"]);
    for (const active of [await listInbox(them.id, activeSent), await listSent(me.id, activeSent)]) {
      expect(names(active)).toEqual(["b", "d"]);
    }
  });

  it("never has another user's lists, whichever section", async () => {
    const { me, them } = await pair();
    const stranger = await newUser("Stranger");
    await befriend(stranger, them);
    const { owner, householdId } = await home(1);
    await sharedList(owner, householdId, "Their home");
    const one = await sent(me, them, "between us");
    await acceptList(them.id, one.id);
    expect(await sections(stranger)).toEqual(nothing);

    await sent(stranger, them, "from the stranger");
    expect((await sections(me)).received).toEqual([]);
    expect((await sections(me)).sent).toEqual(["between us"]);
    expect((await sections(me)).household).toEqual([]);
    expect((await sections(me)).mine).toEqual(["between us"]);
  });

  it("has the household's lists with their marks, for members only and while they are members", async () => {
    const { owner, members, householdId } = await home(1);
    const member = members[0];
    const listId = await sharedList(owner, householdId, "Home list");
    await addItem(shelfOf(owner, householdId), listId, crypto.randomUUID(), thing("Milk"));
    await addItem(shelfOf(owner, householdId), listId, crypto.randomUUID(), thing("Eggs"));
    const item = (await getPrisma().listItem.findFirstOrThrow({ where: { listId } })).id;
    await markHouseholdItem(shelfOf(member, householdId), listId, item, "unavailable");
    for (const user of [owner, member]) {
      const overview = await listsOverview(user.id);
      expect(overview.household).toEqual([{ id: listId, name: "Home list", itemCount: 2, done: 1 }]);
      expect(overview.mine).toEqual([]);
    }
    await leaveHousehold(member.id, householdId, false);
    expect(await sections(member)).toEqual(nothing);
  });
});

describe("the stamp of the Lists page", () => {
  it("stays while nothing changes", async () => {
    const { me, them } = await pair();
    await sent(me, them);
    expect(await stamp(me)).toBe(await stamp(me));
    expect(await stamp(them)).toBe(await stamp(them));
  });

  it("changes on both sides with sending, answering, shopping and cancelling", async () => {
    const { me, them } = await pair();
    let id = "";
    let items: string[] = [];
    await changesStamp(
      [me, them],
      [
        ["send", async () => ({ id, items } = await sent(me, them))],
        ["accept", () => acceptList(them.id, id)],
        ["mark", () => markItem(them.id, id, items[0], "bought")],
        ["unmark", () => markItem(them.id, id, items[0], null)],
        ["finish", () => finishList(them.id, id, 2)],
        ["reopen", () => reopenList(them.id, id)],
      ],
    );
    const second = await sent(me, them, "Second");
    await changesStamp([me, them], [["cancel", () => cancelList(me.id, second.id)]]);
    const third = await sent(me, them, "Third");
    await changesStamp([me, them], [["decline", () => declineList(them.id, third.id)]]);
  });

  it("does not change from bought to unavailable, which only the list's own page shows", async () => {
    const { me, them } = await pair();
    const { id, items } = await sent(me, them);
    await acceptList(them.id, id);
    await markItem(them.id, id, items[0], "bought");
    const state = async () => ({
      lists: [await stamp(me), await stamp(them)],
      views: [await viewStamp(me.id, "sent"), await viewStamp(them.id, "inbox")],
      page: (await getShopping(me.id, id, "sent"))!,
    });
    const before = await state();
    await markItem(them.id, id, items[0], "unavailable");
    const after = await state();
    expect(after.lists).toEqual(before.lists);
    after.views.forEach((view, i) => expect(view).not.toBe(before.views[i]));
    expect(after.page.version).toBeGreaterThan(before.page.version);
    expect(after.page.marks).toEqual({ [items[0]]: "unavailable" });
  });

  it("changes with one's own lists", async () => {
    const me = await newUser();
    let listId = "";
    await changesStamp(
      [me],
      [
        ["make", async () => (listId = await listWith(me))],
        ["rename", () => renameList(me.id, listId, "Other")],
        ["add", () => addItem(me.id, listId, crypto.randomUUID(), thing("Tea"))],
        ["remove an item", async () => removeItem(me.id, listId, (await getList(me.id, listId))!.items[0].id)],
        ["delete", () => deleteList(me.id, listId)],
      ],
    );
  });

  it("changes with the household's lists and marks, and with joining and leaving", async () => {
    const { owner, members, householdId } = await home(1);
    const member = members[0];
    const shelf = shelfOf(member, householdId);
    let listId = "";
    let item = "";
    await changesStamp(
      [owner, member],
      [
        ["make", async () => (listId = await sharedList(owner, householdId))],
        ["add", () => addItem(shelf, listId, crypto.randomUUID(), thing())],
        ["mark", async () => {
          item = (await getPrisma().listItem.findFirstOrThrow({ where: { listId } })).id;
          await markHouseholdItem(shelf, listId, item, "bought");
        }],
        ["clear", () => clearBought(shelf, listId, [item])],
        ["rename", () => renameList(shelf, listId, "Other")],
      ],
    );
    const late = await newUser("Late");
    await changesStamp([late], [["join", () => join(late, householdId)]]);
    await changesStamp([late], [["leave", () => leaveHousehold(late.id, householdId, false)]]);
  });

  it("is what /api/shopping?view=lists answers to its user, and to nobody signed out", async () => {
    const { me, them } = await pair();
    await sent(me, them);
    const ask = () => GET(new NextRequest("http://localhost/api/shopping?view=lists"));
    const signedOut = await ask();
    expect(signedOut.status).toBe(401);
    expect(await signedOut.json()).toEqual({});
    for (const user of [me, them]) {
      request = fakeRequest();
      await startSession(user.id);
      const response = await ask();
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toEqual({ stamp: await stamp(user) });
    }
  });
});

describe("a declined list", () => {
  async function declined() {
    const { me, them } = await pair();
    const one = await sent(me, them);
    expect(await declineList(them.id, one.id)).toBe("declined");
    return { me, them, ...one };
  }

  it("can never be accepted, marked, finished or reopened", async () => {
    const { them, id, items } = await declined();
    const before = await row(id);
    expect(await acceptList(them.id, id)).toBe("answered");
    expect(await markItem(them.id, id, items[0], "bought")).toBe("gone");
    expect(await finishList(them.id, id, 2)).toBe("gone");
    expect(await reopenList(them.id, id)).toBe("gone");

    request = fakeRequest();
    await startSession(them.id);
    for (const intent of ["mark", "finish", "reopen"]) {
      const data = new FormData();
      for (const [key, value] of Object.entries({ intent, id, itemId: items[0], mark: "bought", unmarked: "2" })) {
        data.set(key, value);
      }
      await expect(shopAction({ id: 0 }, data), intent).rejects.toMatchObject({
        digest: expect.stringContaining(";/?note=gone;"),
      });
    }
    const response = await POST(
      new NextRequest("http://localhost/api/shopping", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ listId: id, itemId: items[0], mark: "bought", client: crypto.randomUUID(), seq: 1 }),
      }),
    );
    expect(await response.json()).toEqual({ result: "gone" });

    expect(await row(id)).toEqual(before);
    expect(await getPrisma().sentItem.count({ where: { sentListId: id, mark: { not: null } } })).toBe(0);
  });

  it("is not counted as waiting for the recipient", async () => {
    const { them } = await declined();
    expect((await waitingCounts(them)).inbox).toBe(0);
  });

  it.each(["remove by sender", "remove by recipient", "block by sender", "block by recipient"])(
    "stays with both after %s",
    async (how) => {
      const { me, them, id } = await declined();
      const end = how.startsWith("remove") ? removeContact : blockContact;
      const [actor, other] = how.endsWith("sender") ? [me, them] : [them, me];
      await end(actor, other.id);
      expect(await listInbox(them.id)).toHaveLength(1);
      expect(await listSent(me.id)).toHaveLength(1);
      expect(await row(id)).not.toBeNull();
    },
  );

  it.each(["sender", "recipient"])("that the %s removed stays with the other after the contact ends", async (who) => {
    const { me, them, id } = await declined();
    await (who === "sender" ? removeSent(me.id, id) : removeReceived(them.id, id));
    await removeContact(me, them.id);
    expect(await listInbox(them.id)).toHaveLength(who === "sender" ? 1 : 0);
    expect(await listSent(me.id)).toHaveLength(who === "sender" ? 0 : 1);
    await (who === "sender" ? removeReceived(them.id, id) : removeSent(me.id, id));
    expect(await row(id)).toBeNull();
  });

  it("leaves no row when both remove it at once", async () => {
    for (let i = 0; i < 8; i++) {
      const { me, them, id } = await declined();
      expect(await Promise.all([removeReceived(them.id, id), removeSent(me.id, id)])).toEqual(["removed", "removed"]);
      expect(await row(id)).toBeNull();
    }
  });
});
