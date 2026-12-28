import { afterAll, describe, expect, it } from "vitest";

import { getPrisma } from "@/lib/prisma";
import { formatDate } from "@/lists/format";
import { addItem, deleteList, removeItem, renameList, updateItem } from "@/lists/lists";
import {
  acceptList,
  cancelList,
  declineList,
  getSentList,
  listInbox,
  listSent,
  removeReceived,
  removeSent,
  sendList,
} from "@/sending/sent";

import { newUser } from "./contacts-helpers";
import { itemsOf, newList, thing } from "./lists-helpers";
import {
  fillLog,
  listWith,
  logged,
  oneSent,
  row,
  rowsBetween,
  send,
  sending,
  sentBy,
} from "./sending-helpers";
import { resetSharedClient } from "./test-database";

afterAll(resetSharedClient);

const itemRows = (sentListId: string) => getPrisma().sentItem.count({ where: { sentListId } });

describe("sending a copy", () => {
  it("copies the name and every item field, in order", async () => {
    const { me, others } = await sending();
    const listId = await newList(me.id, "قائمة Friday");
    const items = [
      thing("Zucchini", { quantity: "1.5", unit: "kg", note: "green" }),
      thing("حليب", { quantity: "2", unit: "litre" }),
      thing("Apples", { quantity: "100000" }),
    ];
    for (const item of items) await addItem(me.id, listId, crypto.randomUUID(), item);

    expect(await send(me, listId, others)).toBe("sent");
    const [card] = await listInbox(others[0].id);
    expect(card).toMatchObject({ name: "قائمة Friday", person: "Sender", itemCount: 3, status: "waiting" });
    const got = await getSentList(others[0].id, card.id, "inbox");
    expect(got!.items.map(({ name, quantity, unit, note }) => ({ name, quantity, unit, note }))).toEqual(items);
    expect(await getSentList(me.id, card.id, "sent")).toMatchObject({ person: "Recipient 1", status: "waiting" });
  });

  it("keeps the copy through later edits and deletion of the list", async () => {
    const { me, them, listId, id } = await oneSent();
    const [item] = await itemsOf(me.id, listId);
    const before = await getSentList(them.id, id, "inbox");

    await updateItem(me.id, listId, item.id, thing("Changed", { quantity: "9" }));
    await addItem(me.id, listId, crypto.randomUUID(), thing("Extra"));
    await renameList(me.id, listId, "Renamed");
    await removeItem(me.id, listId, item.id);
    expect(await getSentList(them.id, id, "inbox")).toEqual(before);
    await deleteList(me.id, listId);
    expect(await getSentList(them.id, id, "inbox")).toEqual(before);
  });

  it("refuses an empty list, no recipients and lists that are not the sender's", async () => {
    const { me, others, listId } = await sending();
    const empty = await newList(me.id);
    expect(await send(me, empty, others)).toBe("empty");
    expect(await send(me, listId, [])).toBe("noRecipients");

    const theirs = await listWith(others[0], ["Secret"]);
    for (const id of [theirs, crypto.randomUUID(), "nonsense", ""]) {
      expect(await send(me, id, others), id).toBe("listGone");
    }
    expect(await sentBy(me.id)).toBe(0);
    expect(await logged(me.id)).toBe(0);
  });

  it("sends only to current contacts, and to all or none", async () => {
    const { me, others, listId } = await sending();
    const stranger = await newUser();
    for (const id of [stranger.id, me.id, crypto.randomUUID(), "nonsense"]) {
      expect(await sendList(me, listId, [others[0].id, id], crypto.randomUUID()), id).toBe("notContact");
      expect(await sendList(me, listId, [id], crypto.randomUUID()), id).toBe("notContact");
    }
    expect(await sentBy(me.id)).toBe(0);
    expect(await logged(me.id)).toBe(0);
  });

  it("gives each recipient a separate record that says nothing about the others", async () => {
    const { me, others, listId } = await sending(2);
    const [b, c] = others;
    // The same person ticked twice, also in capitals, gets one.
    expect(await sendList(me, listId, [b.id, b.id.toUpperCase(), c.id], crypto.randomUUID())).toBe("sent");
    expect(await sentBy(me.id)).toBe(2);
    expect(await logged(me.id)).toBe(2);
    const [mine] = await listInbox(b.id);
    const [theirs] = await listInbox(c.id);
    expect(mine.id).not.toBe(theirs.id);
    const detail = JSON.stringify([await listInbox(b.id), await getSentList(b.id, mine.id, "inbox")]);
    expect(detail).not.toContain(c.id);
    expect(detail).not.toContain(c.name);
    expect(await acceptList(b.id, mine.id)).toBe("accepted");
    expect((await row(theirs.id))!.status).toBe("waiting");
  });

  it("sends one form once, also in parallel, but a new form again", async () => {
    const { me, others, listId } = await sending(2);
    const key = crypto.randomUUID();
    const results = await Promise.all(Array.from({ length: 6 }, () => send(me, listId, others, key)));
    expect(results).toEqual(Array(6).fill("sent"));
    expect(await sentBy(me.id)).toBe(2);
    expect(await logged(me.id)).toBe(2);
    // Still once when the address is written in capitals.
    expect(await send(me, listId.toUpperCase(), others, key)).toBe("sent");
    expect(await sentBy(me.id)).toBe(2);
    // A repeat after the list is gone is still the same send.
    await deleteList(me.id, listId);
    expect(await send(me, listId, others, key)).toBe("sent");

    const again = await listWith(me);
    expect(await send(me, again, others)).toBe("sent");
    expect(await send(me, again, others)).toBe("sent");
    expect(await sentBy(me.id)).toBe(6);
  });

  it("sends a changed list again from the same form, and each version once", async () => {
    const { me, others, listId } = await sending(2);
    const key = crypto.randomUUID();
    const [item] = await itemsOf(me.id, listId);
    await send(me, listId, others, key);
    const changes = [
      () => addItem(me.id, listId, crypto.randomUUID(), thing("Eggs")),
      () => updateItem(me.id, listId, item.id, thing("Milk", { quantity: "2" })),
      () => removeItem(me.id, listId, item.id),
      () => renameList(me.id, listId, "Renamed"),
    ];
    for (const [index, change] of changes.entries()) {
      await change();
      const copies = (index + 2) * 2;
      const results = await Promise.all([1, 2, 3].map(() => send(me, listId, others, key)));
      expect(results).toEqual(Array(3).fill("sent"));
      expect(await sentBy(me.id)).toBe(copies);
      expect(await send(me, listId, others, key)).toBe("sent");
      expect(await sentBy(me.id)).toBe(copies);
      expect(await logged(me.id)).toBe(copies);
    }
  });

  it("gives an added recipient of the same form a copy, and nobody a second one", async () => {
    const { me, others, listId } = await sending(2);
    const [b, c] = others;
    const key = crypto.randomUUID();
    await send(me, listId, [b], key);
    for (let i = 0; i < 2; i++) expect(await send(me, listId, [b, c], key)).toBe("sent");
    expect(await rowsBetween(me.id, b.id)).toHaveLength(1);
    expect(await rowsBetween(me.id, c.id)).toHaveLength(1);
    expect(await logged(me.id)).toBe(2);
  });

  it("gives one copy each when the recipient is added by parallel requests", async () => {
    const { me, others, listId } = await sending(2);
    const [b, c] = others;
    const key = crypto.randomUUID();
    const results = await Promise.all(
      [[b], [b, c], [b], [c, b], [b, c], [c]].map((to) => send(me, listId, to, key)),
    );
    expect(results).toEqual(Array(6).fill("sent"));
    expect(await rowsBetween(me.id, b.id)).toHaveLength(1);
    expect(await rowsBetween(me.id, c.id)).toHaveLength(1);
    expect(await logged(me.id)).toBe(2);
  });

  it("does not count those who already got it against the limits", async () => {
    const { me, others, listId } = await sending(2);
    const [b, c] = others;
    const key = crypto.randomUUID();
    await send(me, listId, [b], key);
    for (let i = 0; i < 9; i++) await send(me, listId, [b]);
    await fillLog(me.id, 39); // 49 of 50 today.
    expect(await send(me, listId, [b, c], key)).toBe("sent");
    expect(await rowsBetween(me.id, b.id)).toHaveLength(10);
    expect(await rowsBetween(me.id, c.id)).toHaveLength(1);
  });

  it("does not let one user's key block another's", async () => {
    const [one, two] = [await sending(), await sending()];
    const key = crypto.randomUUID();
    await send(one.me, one.listId, one.others, key);
    await send(two.me, two.listId, two.others, key);
    expect(await sentBy(one.me.id)).toBe(1);
    expect(await sentBy(two.me.id)).toBe(1);
  });
});

describe("the two views", () => {
  it("orders the inbox by waiting first, then newest, and the sent view by newest", async () => {
    const { me, others, listId } = await sending();
    const them = others[0];
    for (const name of ["a", "b", "c", "d"]) {
      await renameList(me.id, listId, name);
      await send(me, listId, others);
    }
    const rows = await rowsBetween(me.id, them.id);
    for (const [index, { id }] of rows.entries()) {
      await getPrisma().sentList.update({ where: { id }, data: { createdAt: new Date(Date.UTC(2026, 0, index + 1)) } });
    }
    const byName = (name: string) => rows.find((r) => r.name === name)!.id;
    await acceptList(them.id, byName("d"));
    await acceptList(them.id, byName("b"));
    expect((await listInbox(them.id)).map((r) => r.name)).toEqual(["c", "a", "d", "b"]);
    expect((await listSent(me.id)).map((r) => r.name)).toEqual(["d", "c", "b", "a"]);
  });

  it.each(["sender first", "recipient first"])("keeps a declined list until both removed it, %s", async (order) => {
    const { me, them, id } = await oneSent();
    expect(await declineList(them.id, id)).toBe("declined");
    expect(await declineList(them.id, id)).toBe("declined");
    expect(await acceptList(them.id, id)).toBe("answered");
    expect(await cancelList(me.id, id)).toBe("answered");
    expect((await row(id))!.status).toBe("declined");
    expect(await listInbox(them.id)).toMatchObject([{ id, status: "declined", person: "Sender" }]);
    expect(await getSentList(them.id, id, "inbox")).toMatchObject({ status: "declined", items: [{ name: "Milk" }] });
    expect(await listSent(me.id)).toMatchObject([{ status: "declined" }]);

    const bySender = async () => {
      expect(await removeSent(me.id, id)).toBe("removed");
      expect(await removeSent(me.id, id)).toBe("gone");
      expect(await getSentList(me.id, id, "sent")).toBeNull();
    };
    const byRecipient = async () => {
      expect(await removeReceived(them.id, id)).toBe("removed");
      expect(await removeReceived(them.id, id)).toBe("gone");
      expect(await getSentList(them.id, id, "inbox")).toBeNull();
      expect(await listInbox(them.id)).toEqual([]);
      expect(await acceptList(them.id, id)).toBe("gone");
      expect(await declineList(them.id, id)).toBe("gone");
    };
    const [first, second] = order === "sender first" ? [bySender, byRecipient] : [byRecipient, bySender];
    await first();
    expect(await row(id)).not.toBeNull();
    expect(await itemRows(id)).toBe(1);
    await second();
    expect(await row(id)).toBeNull();
    expect(await itemRows(id)).toBe(0);
  });

  it.each(["sender first", "recipient first"])("keeps an accepted list until both removed it, %s", async (order) => {
    const { me, them, id } = await oneSent();
    expect(await acceptList(them.id, id)).toBe("accepted");
    expect(await acceptList(them.id, id)).toBe("accepted");
    expect(await declineList(them.id, id)).toBe("answered");
    expect(await cancelList(me.id, id)).toBe("answered");

    const steps = [
      async () => {
        expect(await removeSent(me.id, id)).toBe("removed");
        expect(await getSentList(me.id, id, "sent")).toBeNull();
        expect(await cancelList(me.id, id)).toBe("gone");
      },
      async () => {
        expect(await removeReceived(them.id, id)).toBe("removed");
        expect(await removeReceived(them.id, id)).toBe("gone");
        expect(await getSentList(them.id, id, "inbox")).toBeNull();
        expect(await acceptList(them.id, id)).toBe("gone");
        expect(await declineList(them.id, id)).toBe("gone");
      },
    ];
    if (order === "recipient first") steps.reverse();
    await steps[0]();
    expect(await row(id)).not.toBeNull();
    expect(await getSentList(order === "sender first" ? them.id : me.id, id, order === "sender first" ? "inbox" : "sent")).not.toBeNull();
    await steps[1]();
    expect(await row(id)).toBeNull();
    expect(await itemRows(id)).toBe(0);
  });

  it("cancels a waiting list for both, but the send still counts", async () => {
    const { me, them, id } = await oneSent();
    expect(await removeSent(me.id, id)).toBe("gone");
    expect(await removeReceived(them.id, id)).toBe("gone");
    expect(await cancelList(me.id, id)).toBe("cancelled");
    expect(await cancelList(me.id, id)).toBe("gone");
    expect(await row(id)).toBeNull();
    expect(await listInbox(them.id)).toEqual([]);
    expect(await acceptList(them.id, id)).toBe("gone");
    expect(await logged(me.id)).toBe(1);
  });
});

describe("access", () => {
  it("lets only the right person read and change, and treats other IDs alike", async () => {
    const { me, them, id } = await oneSent();
    const stranger = await newUser();
    const before = await row(id);
    for (const [user, target] of [[stranger.id, id], [stranger.id, crypto.randomUUID()], [stranger.id, "nonsense"], [me.id, ""]]) {
      expect(await getSentList(user, target, "inbox")).toBeNull();
      if (user === stranger.id) expect(await getSentList(user, target, "sent")).toBeNull();
      expect(await acceptList(user, target)).toBe("gone");
      expect(await declineList(user, target)).toBe("gone");
      expect(await removeReceived(user, target)).toBe("gone");
      if (user === stranger.id) {
        expect(await cancelList(user, target)).toBe("gone");
        expect(await removeSent(user, target)).toBe("gone");
      }
    }
    // Each on the wrong side.
    expect(await getSentList(them.id, id, "sent")).toBeNull();
    expect(await cancelList(them.id, id)).toBe("gone");
    expect(await removeSent(them.id, id)).toBe("gone");
    expect(await row(id)).toEqual(before);
  });

  it("deletes copies and send records with either account", async () => {
    for (const who of ["me", "them"] as const) {
      const sent = await oneSent();
      await getPrisma().user.delete({ where: { id: sent[who].id } });
      expect(await row(sent.id)).toBeNull();
      expect(await itemRows(sent.id)).toBe(0);
      expect(await logged(sent.me.id)).toBe(who === "me" ? 0 : 1);
    }
  });
});

describe("dates", () => {
  it("are the Gregorian date in Riyadh", () => {
    const late = new Date("2026-03-31T21:00:00Z");
    const before = new Date("2026-03-31T20:59:59Z");
    expect(formatDate("en", late)).toBe("1 Apr 2026");
    expect(formatDate("en", before)).toBe("31 Mar 2026");
    expect(formatDate("ar", late).replace(/\u200f/g, "")).toBe("٠١/٠٤/٢٠٢٦");
  });
});
