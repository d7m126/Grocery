import { afterAll, describe, expect, it } from "vitest";

import { getPrisma } from "@/lib/prisma";
import { UNITS } from "@/lists/item";
import {
  addItem,
  createList,
  deleteList,
  getList,
  listLists,
  MAX_ITEMS,
  MAX_LISTS,
  removeItem,
  renameList,
  updateItem,
} from "@/lists/lists";

import { newUser } from "./contacts-helpers";
import { fillItems, fillLists, itemCount, itemsOf, listCount, newList, thing } from "./lists-helpers";
import { resetSharedClient } from "./test-database";

afterAll(resetSharedClient);

const id = () => crypto.randomUUID();
const times = <T>(n: number, work: (i: number) => Promise<T>) =>
  Promise.all(Array.from({ length: n }, (_, i) => work(i)));
const later = () => new Promise((resolve) => setTimeout(resolve, 5));
const names = async (userId: string) => (await listLists(userId)).map((list) => list.name);

describe("lists", () => {
  it("shows only own lists, most recently changed first, with item counts", async () => {
    const [me, other] = [await newUser(), await newUser()];
    expect(await listLists(me.id)).toEqual([]);

    const a = await newList(me.id, "A");
    await later();
    const b = await newList(me.id, "B");
    await later();
    await newList(me.id, "C");
    await newList(other.id, "Not mine");
    expect(await names(me.id)).toEqual(["C", "B", "A"]);

    const moves = async (change: () => Promise<unknown>) => {
      await later();
      await change();
      expect((await names(me.id))[0]).toBe("A");
      await later();
      await renameList(me.id, b, "B");
      expect((await names(me.id))[0]).toBe("B");
    };
    await moves(() => addItem(me.id, a, id(), thing()));
    const [item] = await itemsOf(me.id, a);
    await moves(() => updateItem(me.id, a, item.id, thing("Eggs")));
    await moves(() => renameList(me.id, a, "A"));
    await addItem(me.id, a, id(), thing("Bread"));
    await moves(() => removeItem(me.id, a, item.id));

    expect((await listLists(me.id)).find((list) => list.id === a)).toEqual({ id: a, name: "A", itemCount: 1 });
  });

  it("keeps items in the order added, also after an edit", async () => {
    const me = await newUser();
    const list = await newList(me.id);
    for (const name of ["one", "two", "three"]) {
      expect(await addItem(me.id, list, id(), thing(name))).toBe("added");
      await later();
    }
    const [first] = await itemsOf(me.id, list);
    await updateItem(me.id, list, first.id, thing("first"));

    expect((await itemsOf(me.id, list)).map((item) => item.name)).toEqual(["first", "two", "three"]);
  });

  it("stores quantities exactly, every unit, and clears what an edit leaves empty", async () => {
    const me = await newUser();
    const list = await newList(me.id);
    const quantities = ["0.001", "0.1", "0.007", "1.005", "99999.999", "100000"];
    for (const quantity of quantities) {
      await addItem(me.id, list, id(), thing(quantity, { quantity }));
    }
    for (const unit of UNITS) await addItem(me.id, list, id(), thing(unit, { unit }));
    const items = await itemsOf(me.id, list);
    expect(items.map((item) => item.quantity).filter(Boolean).sort()).toEqual([...quantities].sort());
    expect(items.map((item) => item.unit).filter(Boolean).sort()).toEqual([...UNITS].sort());

    const full = thing("full", { quantity: "2", unit: "kg", note: "ripe" });
    await updateItem(me.id, list, items[0].id, full);
    expect((await itemsOf(me.id, list)).find((item) => item.id === items[0].id)).toMatchObject(full);
    await updateItem(me.id, list, items[0].id, thing("bare"));
    expect((await itemsOf(me.id, list)).find((item) => item.id === items[0].id)).toMatchObject(thing("bare"));
  });

  it("deletes the items with the list, and the lists with the user", async () => {
    const me = await newUser();
    const [a, b] = [await newList(me.id), await newList(me.id)];
    await fillItems(a, 3);
    await fillItems(b, 2);

    expect(await deleteList(me.id, a)).toBe("deleted");
    expect(await itemCount(a)).toBe(0);
    await getPrisma().user.delete({ where: { id: me.id } });
    expect(await listCount(me.id)).toBe(0);
    expect(await itemCount(b)).toBe(0);
  });

  it("has database checks behind the app's rules", async () => {
    const me = await newUser();
    const list = await newList(me.id);
    const insert = (data: object) =>
      getPrisma().listItem.create({ data: { id: id(), listId: list, name: "x", ...data } });
    for (const data of [{ name: "" }, { quantity: 0 }, { quantity: -1 }, { quantity: 100000.001 }, { note: "" }]) {
      await expect(insert(data), JSON.stringify(data)).rejects.toThrow();
    }
    await expect(getPrisma().groceryList.create({ data: { ownerId: me.id, name: "" } })).rejects.toThrow();
  });
});

describe("ownership", () => {
  it("treats another user's list exactly like an unknown one", async () => {
    const [me, stranger] = [await newUser(), await newUser()];
    const list = await newList(me.id, "Private");
    await addItem(me.id, list, id(), thing());
    const [item] = await itemsOf(me.id, list);

    for (const target of [list, id(), "nonsense", "", "' OR 1=1 --"]) {
      expect(await getList(stranger.id, target)).toBeNull();
      expect(await renameList(stranger.id, target, "Taken")).toBe("listGone");
      expect(await addItem(stranger.id, target, id(), thing())).toBe("listGone");
      expect(await addItem(stranger.id, target, item.id, thing())).toBe("listGone");
      expect(await updateItem(stranger.id, target, item.id, thing("Taken"))).toBe("listGone");
      expect(await removeItem(stranger.id, target, item.id)).toBe("listGone");
      expect(await deleteList(stranger.id, target)).toBe("listGone");
    }
    expect(await getList(me.id, list)).toMatchObject({ name: "Private", items: [{ name: "Milk" }] });
  });

  it("needs the item to be in the given list", async () => {
    const [me, stranger] = [await newUser(), await newUser()];
    const [a, b] = [await newList(me.id), await newList(me.id)];
    const theirs = await newList(stranger.id);
    await addItem(me.id, a, id(), thing("in A"));
    await addItem(stranger.id, theirs, id(), thing("theirs"));
    const [mine] = await itemsOf(me.id, a);
    const [foreign] = await itemsOf(stranger.id, theirs);

    for (const [list, item] of [[b, mine.id], [a, foreign.id], [a, id()], [a, "nonsense"]]) {
      expect(await updateItem(me.id, list, item, thing("Changed"))).toBe("itemGone");
      expect(await removeItem(me.id, list, item)).toBe("itemGone");
    }
    expect((await itemsOf(me.id, a)).map((i) => i.name)).toEqual(["in A"]);
    expect((await itemsOf(stranger.id, theirs)).map((i) => i.name)).toEqual(["theirs"]);
  });

  it("never reuses another user's ID sent as a form key", async () => {
    const [me, stranger] = [await newUser(), await newUser()];
    const theirs = await newList(stranger.id, "Weekly");
    await addItem(stranger.id, theirs, id(), thing());
    const [foreign] = await itemsOf(stranger.id, theirs);

    const made = await createList(me.id, theirs, "Weekly");
    expect(made).not.toEqual({ id: theirs });
    const mine = (made as { id: string }).id;
    expect(await addItem(me.id, mine, foreign.id, thing())).toBe("added");
    expect((await itemsOf(me.id, mine))[0].id).not.toBe(foreign.id);
    expect(await itemCount(theirs)).toBe(1);
  });
});

describe("another user's ID as a form key", () => {
  it("behaves exactly like an unused key", async () => {
    const [me, stranger] = [await newUser(), await newUser()];
    const theirs = await newList(stranger.id, "Weekly");
    await addItem(stranger.id, theirs, id(), thing());
    const [foreign] = await itemsOf(stranger.id, theirs);
    const mine = await newList(me.id, "Mine");

    const seen = [];
    for (const key of [theirs, foreign.id, id()]) {
      // Same name and fields as the foreign rows, then sent again.
      const made = (await createList(me.id, key, "Weekly")) as { id: string };
      const again = (await createList(me.id, key, "Weekly")) as { id: string };
      const added = [await addItem(me.id, mine, key, thing()), await addItem(me.id, mine, key, thing())];
      seen.push({ sameList: made.id === again.id, keyIsId: made.id === key, added });
    }
    expect(seen).toEqual(Array(3).fill({ sameList: true, keyIsId: false, added: ["added", "added"] }));
    expect(await listCount(me.id)).toBe(4);
    const rows = await itemsOf(me.id, mine);
    expect(rows).toHaveLength(3);
    for (const row of rows) expect([theirs, foreign.id]).not.toContain(row.id);
    expect(await itemCount(theirs)).toBe(1);

    await fillLists(me.id, 96);
    await fillItems(mine, 197);
    for (const key of [theirs, foreign.id, id()].map((k) => k.toUpperCase())) {
      expect(await createList(me.id, key, "Weekly")).toEqual({ error: "listLimit" });
      expect(await addItem(me.id, mine, key, thing())).toBe("itemLimit");
    }
  });
});

describe("sending the same form twice", () => {
  it("makes one list, also in parallel", async () => {
    const me = await newUser();
    const key = id();
    const results = await times(10, () => createList(me.id, key, "Twice"));
    expect(results[0]).toHaveProperty("id");
    expect(results[0]).not.toEqual({ id: key });
    expect(results).toEqual(Array(10).fill(results[0]));
    expect(await listCount(me.id)).toBe(1);
  });

  it("makes one item, also in parallel", async () => {
    const me = await newUser();
    const list = await newList(me.id);
    for (const item of [
      thing(),
      thing("Rice", { quantity: "0.001", unit: "kg", note: "basmati" }),
      thing("Water", { quantity: "100000", unit: "ml" }),
    ]) {
      const key = id();
      expect(await times(8, () => addItem(me.id, list, key, item))).toEqual(Array(8).fill("added"));
    }
    expect(await itemCount(list)).toBe(3);
  });

  it("makes something new when anything differs", async () => {
    const me = await newUser();
    const [a, b] = [await newList(me.id), await newList(me.id)];
    const key = id();
    await addItem(me.id, a, key, thing());
    await addItem(me.id, a, key, thing("Milk", { note: "another" }));
    await addItem(me.id, a, key, thing("Eggs"));
    await addItem(me.id, b, key, thing());
    expect(await itemCount(a)).toBe(3);
    expect(await itemCount(b)).toBe(1);

    const listKey = id();
    await createList(me.id, listKey, "one");
    await createList(me.id, listKey, "two");
    expect(await listCount(me.id)).toBe(4);
    expect(await createList(me.id, "not an id", "three")).toHaveProperty("id");
  });
});

describe("limits", () => {
  it("allows 100 lists per user, also in parallel, and frees room on delete", async () => {
    expect(MAX_LISTS).toBe(100);
    const me = await newUser();
    await fillLists(me.id, 95);

    const results = await times(15, (i) => createList(me.id, id(), `L${i}`));

    expect(results.filter((r) => "id" in r)).toHaveLength(5);
    expect(results.filter((r) => "error" in r)).toEqual(Array(10).fill({ error: "listLimit" }));
    expect(await listCount(me.id)).toBe(100);
    const made = results.find((r) => "id" in r) as { id: string };
    await deleteList(me.id, made.id);
    expect(await createList(me.id, id(), "again")).toHaveProperty("id");
    expect(await createList((await newUser()).id, id(), "theirs")).toHaveProperty("id");
  });

  it("allows 200 items per list, also in parallel, and frees room on remove", async () => {
    expect(MAX_ITEMS).toBe(200);
    const me = await newUser();
    const list = await newList(me.id);
    await fillItems(list, 195);

    const results = await times(15, (i) => addItem(me.id, list, id(), thing(`I${i}`)));

    expect(results.filter((r) => r === "added")).toHaveLength(5);
    expect(results.filter((r) => r === "itemLimit")).toHaveLength(10);
    expect(await itemCount(list)).toBe(200);
    const [item] = await itemsOf(me.id, list);
    expect(await updateItem(me.id, list, item.id, thing("edit at the limit"))).toBe("saved");
    await removeItem(me.id, list, item.id);
    expect(await addItem(me.id, list, id(), thing())).toBe("added");
    expect(await addItem(me.id, await newList(me.id), id(), thing())).toBe("added");
  });

  it("answers a double tap on the last free place with the one row", async () => {
    const me = await newUser();
    await fillLists(me.id, 99);
    const key = id();
    const [first, second] = await times(2, () => createList(me.id, key, "last"));
    expect(second).toEqual(first);
    const { id: list } = first as { id: string };
    expect(await listCount(me.id)).toBe(100);
    await fillItems(list, 199);
    const itemKey = id();
    expect(await times(2, () => addItem(me.id, list, itemKey, thing()))).toEqual(["added", "added"]);
    expect(await itemCount(list)).toBe(200);
  });

  it("copes with a delete at the same moment as adds", async () => {
    const me = await newUser();
    const list = await newList(me.id);
    const results = await Promise.all([
      addItem(me.id, list, id(), thing("a")),
      deleteList(me.id, list),
      addItem(me.id, list, id(), thing("b")),
    ]);
    expect(results[1]).toBe("deleted");
    for (const result of [results[0], results[2]]) expect(["added", "listGone"]).toContain(result);
    expect(await itemCount(list)).toBe(0);
  });
});
