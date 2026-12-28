import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { startSession } from "@/auth/session";
import { getPrisma } from "@/lib/prisma";
import { createListAction, listAction } from "@/lists/actions";
import { emptyItem } from "@/lists/item";
import { deleteList, removeItem } from "@/lists/lists";
import type { ListState } from "@/lists/state";

import { fakeRequest, randomPhone } from "./auth-helpers";
import { newUser, type TestUser } from "./contacts-helpers";
import { create as createHouseholdOf } from "./household-helpers";
import { fillItems, fillLists, itemCount, itemsOf, listCount, newList } from "./lists-helpers";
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

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};
const initial: ListState = { id: 0, values: emptyItem, key: "" };

async function signedIn(me: TestUser) {
  request = fakeRequest();
  await startSession(me.id);
}
async function act(me: TestUser, fields: Record<string, string>) {
  await signedIn(me);
  return listAction(initial, form(fields));
}
async function create(me: TestUser, name: string, key: string = crypto.randomUUID()) {
  await signedIn(me);
  return createListAction({ id: 0, name: "", key }, form({ name, key }));
}
const redirectTo = (path: string) => ({ digest: expect.stringContaining(`;${path};`) });

describe("creating a list", () => {
  it("opens the new list, once however often the form is sent", async () => {
    const me = await newUser();
    const key = crypto.randomUUID();
    const first = await create(me, "  Weekly ", key).catch((thrown) => thrown);
    const lists = await getPrisma().groceryList.findMany({ where: { ownerId: me.id } });
    expect(lists).toMatchObject([{ name: "Weekly" }]);
    // The row's ID is made from the key, and is not the key.
    expect(lists[0].id).not.toBe(key);
    expect(first).toMatchObject(redirectTo(`/lists/${lists[0].id}`));
    await expect(create(me, "  Weekly ", key)).rejects.toMatchObject(redirectTo(`/lists/${lists[0].id}`));
    expect(await listCount(me.id)).toBe(1);
  });

  it("keeps the typed name on an error", async () => {
    const me = await newUser();
    for (const [name, error] of [
      ["   ", "listNameRequired"],
      ["a".repeat(61), "listNameTooLong"],
      ["a\u202eb", "nameInvalid"],
    ]) {
      expect(await create(me, name)).toMatchObject({ name, error });
    }
    // Cutting a huge value must never make it acceptable.
    expect(await create(me, "a".repeat(100_000))).toMatchObject({ error: "listNameTooLong" });
    expect(await listCount(me.id)).toBe(0);
  });
});

describe("who a new list is for", () => {
  async function createFor(me: TestUser, household: string, name: string, key: string = crypto.randomUUID()) {
    await signedIn(me);
    return createListAction({ id: 0, name: "", key: "" }, form({ name, household, key }));
  }
  const listsOfHousehold = (householdId: string) =>
    getPrisma().groceryList.findMany({ where: { householdId } });

  it("makes the household's list and opens it, once however often it is sent", async () => {
    const me = await newUser();
    const householdId = await createHouseholdOf(me);
    const key = crypto.randomUUID();
    const first = await createFor(me, householdId, "Shared", key).catch((thrown) => thrown);
    const lists = await listsOfHousehold(householdId);
    expect(lists).toMatchObject([{ name: "Shared", ownerId: null }]);
    expect(first).toMatchObject(redirectTo(`/household/lists/${lists[0].id}`));
    await expect(createFor(me, householdId, "Shared", key)).rejects.toMatchObject(
      redirectTo(`/household/lists/${lists[0].id}`),
    );
    expect(await listsOfHousehold(householdId)).toHaveLength(1);
    expect(await listCount(me.id)).toBe(0);
  });

  it("keeps the name and the choice on an error", async () => {
    const me = await newUser();
    const householdId = await createHouseholdOf(me);
    const key = crypto.randomUUID();
    expect(await createFor(me, householdId, "   ", key)).toMatchObject({
      name: "   ",
      household: householdId,
      key,
      error: "listNameRequired",
    });
    expect(await listsOfHousehold(householdId)).toEqual([]);
  });

  it("refuses a household that the user is not in, and makes no list", async () => {
    const [me, other] = [await newUser(), await newUser()];
    const theirs = await createHouseholdOf(other);
    for (const household of [theirs, crypto.randomUUID(), "nonsense"]) {
      const answer = await createFor(me, household, "Sneaky");
      expect(answer, household).toMatchObject({ name: "Sneaky", household });
      expect(answer.error, household).toBeDefined();
    }
    expect(await listsOfHousehold(theirs)).toEqual([]);
    // Nor does it become the user's own.
    expect(await listCount(me.id)).toBe(0);
    expect(revalidated).toEqual([]);
  });
});

describe("list actions", () => {
  it("adds, edits, renames, removes and deletes, with a message for each", async () => {
    const me = await newUser();
    const listId = await newList(me.id);
    const key = crypto.randomUUID();
    const add = { intent: "add", listId, key, name: "Milk", quantity: "١٫٥", unit: "litre", note: "fresh" };

    const added = await act(me, add);
    expect(added).toMatchObject({ done: "added", intent: "add" });
    expect(added.key).not.toBe(key);
    expect(revalidated).toEqual(["/", `/lists/${listId}`]);
    expect(await act(me, add)).toMatchObject({ done: "added" });
    expect(await itemCount(listId)).toBe(1);
    const [{ id: itemId }] = await itemsOf(me.id, listId);
    expect((await itemsOf(me.id, listId))[0]).toMatchObject({ quantity: "1.5", unit: "litre", note: "fresh" });

    expect(await act(me, { intent: "edit", listId, itemId, name: "Laban" })).toMatchObject({ done: "saved" });
    expect(await act(me, { intent: "rename", listId, name: "Friday" })).toMatchObject({ done: "renamed" });
    expect(await act(me, { intent: "remove", listId, itemId })).toMatchObject({ done: "removed" });
    await expect(act(me, { intent: "deleteList", listId })).rejects.toMatchObject(redirectTo("/"));
    expect(await listCount(me.id)).toBe(0);
  });

  it("returns what was typed with an error, and changes nothing", async () => {
    const me = await newUser();
    const listId = await newList(me.id);
    const typed = { name: "Milk", quantity: "1,5", unit: "kg", note: "n" };
    const key = crypto.randomUUID();
    expect(await act(me, { intent: "add", listId, key, ...typed })).toMatchObject({
      error: "quantity",
      values: typed,
      key,
    });
    expect(await act(me, { intent: "add", listId, name: "" })).toMatchObject({ error: "itemNameRequired" });
    expect(await act(me, { intent: "add", listId, name: "a".repeat(100_000) })).toMatchObject({ error: "itemNameTooLong" });
    expect(await act(me, { intent: "add", listId, name: "x", note: "n".repeat(100_000) })).toMatchObject({ error: "noteTooLong" });
    expect(await act(me, { intent: "rename", listId, name: " " })).toMatchObject({ error: "listNameRequired" });
    expect(await itemCount(listId)).toBe(0);
    for (const intent of ["", "nope", "__proto__", "toString"]) {
      expect(await act(me, { intent, listId })).toMatchObject({ error: "unavailable", intent: undefined });
    }
    expect(await listCount(me.id)).toBe(1);
  });

  it("says clearly that something deleted elsewhere is gone", async () => {
    const me = await newUser();
    const listId = await newList(me.id);
    await act(me, { intent: "add", listId, name: "Milk" });
    const [{ id: itemId }] = await itemsOf(me.id, listId);
    await removeItem(me.id, listId, itemId);
    for (const intent of ["edit", "remove"]) {
      revalidated.length = 0;
      expect(await act(me, { intent, listId, itemId, name: "Laban" })).toMatchObject({ error: "itemGone" });
      expect(revalidated).toContain(`/lists/${listId}`);
    }

    await deleteList(me.id, listId);
    revalidated.length = 0;
    for (const intent of ["add", "edit", "remove", "rename", "deleteList"]) {
      expect(await act(me, { intent, listId, itemId, name: "Laban" }), intent).toMatchObject({ error: "listGone" });
    }
    // Revalidating would replace the page before the message is read.
    expect(revalidated).toEqual([]);
  });

  it("says when a limit is reached", async () => {
    const me = await newUser();
    const listId = await newList(me.id);
    await fillItems(listId, 200);
    expect(await act(me, { intent: "add", listId, name: "One more" })).toMatchObject({
      error: "itemLimit",
      values: { name: "One more" },
    });
    await fillLists(me.id, 99);
    expect(await create(me, "One more")).toMatchObject({ error: "listLimit", name: "One more" });
  });

  it("answers another user's IDs exactly like unknown ones", async () => {
    const [me, stranger] = [await newUser(), await newUser()];
    const listId = await newList(me.id, "Private");
    await act(me, { intent: "add", listId, name: "Milk" });
    const [{ id: itemId }] = await itemsOf(me.id, listId);
    const own = await newList(stranger.id);
    const strip = (state: ListState) => ({ ...state, id: 0, key: "", itemId: "" });

    for (const intent of ["add", "edit", "remove", "rename", "deleteList"]) {
      const real = await act(stranger, { intent, listId, itemId, name: "Taken" });
      const unknown = await act(stranger, { intent, listId: crypto.randomUUID(), itemId: crypto.randomUUID(), name: "Taken" });
      expect(strip(real), intent).toEqual(strip(unknown));
      expect(real.error).toBe("listGone");
    }
    for (const intent of ["edit", "remove"]) {
      expect(await act(stranger, { intent, listId: own, itemId, name: "Taken" })).toMatchObject({ error: "itemGone" });
    }
    expect((await itemsOf(me.id, listId)).map((item) => item.name)).toEqual(["Milk"]);
  });

  it("gives nothing away when another user's ID is sent as a key", async () => {
    const [me, stranger] = [await newUser(), await newUser()];
    const theirs = await newList(me.id, "Private");
    await act(me, { intent: "add", listId: theirs, name: "Milk" });
    const [{ id: theirItem }] = await itemsOf(me.id, theirs);
    const mine = await newList(stranger.id);

    for (const key of [theirs, theirItem, crypto.randomUUID()]) {
      // Every key makes a row, once, and the answers differ only in the new key.
      const add = { intent: "add", listId: mine, key, name: "Milk" };
      for (let i = 0; i < 2; i++) {
        const { id, key: next, ...answer } = await act(stranger, add);
        expect(id).toBeGreaterThan(0);
        expect(next).not.toBe(key);
        expect(answer).toEqual({
          intent: "add",
          itemId: "",
          values: { name: "Milk", quantity: "", unit: "", note: "" },
          done: "added",
        });
      }
      const first = await create(stranger, "Private", key).catch((thrown) => thrown);
      const second = await create(stranger, "Private", key).catch((thrown) => thrown);
      expect(first).toMatchObject({ digest: expect.stringContaining(";/lists/") });
      expect(second.digest).toBe(first.digest);
      expect(first.digest).not.toContain(key);
    }
    expect(await itemCount(mine)).toBe(3);
    expect(await listCount(stranger.id)).toBe(4);
    expect(await itemCount(theirs)).toBe(1);
  });

  it("refuses an add that names another owner, even on the user's own list", async () => {
    const [me, stranger] = [await newUser(), await newUser()];
    const mine = await newList(me.id);
    const theirs = await newList(stranger.id);

    // Typed by the stranger before this user signed in, or simply forged.
    for (const owner of [stranger.id, crypto.randomUUID(), "nonsense", `${me.id} `]) {
      for (const listId of [mine, theirs]) {
        await expect(act(me, { intent: "add", listId, owner, name: "Milk" }), owner).rejects.toMatchObject(
          redirectTo("/"),
        );
      }
    }
    expect(await itemCount(mine)).toBe(0);
    expect(await itemCount(theirs)).toBe(0);
    expect(revalidated).toEqual([]);

    expect(await act(me, { intent: "add", listId: mine, owner: me.id, name: "Milk" })).toMatchObject({ done: "added" });
    // Naming the list's owner gives no right to the list.
    expect(await act(me, { intent: "add", listId: theirs, owner: me.id, name: "Milk" })).toMatchObject({ error: "listGone" });
    expect(await itemCount(mine)).toBe(1);
    expect(await itemCount(theirs)).toBe(0);
  });

  it("sends signed-out and nameless users away without changing anything", async () => {
    const owner = await newUser();
    const listId = await newList(owner.id);
    const add = form({ intent: "add", listId, name: "Milk" });
    const make = form({ name: "New", key: crypto.randomUUID() });
    const back = encodeURIComponent(`/lists/${listId}`);

    await expect(listAction(initial, add)).rejects.toMatchObject(redirectTo(`/sign-in?next=${back}`));
    await expect(createListAction({ id: 0, name: "", key: "" }, make)).rejects.toMatchObject(
      redirectTo("/sign-in?next=%2Flists%2Fnew"),
    );
    await expect(listAction(initial, form({ intent: "add", listId: "//evil.com" }))).rejects.toMatchObject(redirectTo("/sign-in"));

    const nameless = await getPrisma().user.create({ data: { phone: randomPhone() } });
    await startSession(nameless.id);
    await expect(listAction(initial, add)).rejects.toMatchObject(redirectTo(`/welcome?next=${back}`));
    await expect(createListAction({ id: 0, name: "", key: "" }, make)).rejects.toMatchObject(
      redirectTo("/welcome?next=%2Flists%2Fnew"),
    );
    expect(await listCount(nameless.id)).toBe(0);
    expect(await itemCount(listId)).toBe(0);
  });
});
