import { afterAll, describe, expect, it } from "vitest";

import {
  acceptRequest,
  addContact,
  areContacts,
  blockContact,
  blockSender,
  cancelRequest,
  contactsOverview,
  declineRequest,
  listContacts,
  removeContact,
  unblock,
} from "@/contacts/contacts";
import { getPrisma } from "@/lib/prisma";

import { randomPhone } from "./auth-helpers";
import { contactRows, newUser, type TestUser } from "./contacts-helpers";
import { resetSharedClient } from "./test-database";

afterAll(resetSharedClient);

const overview = contactsOverview;
const requestTo = async (from: TestUser, to: TestUser) => {
  expect(await addContact(from, to.phone)).toBe("sent");
  return (await overview(to)).incoming.find((row) => row.phone === from.phone)!.id;
};
const befriend = async (a: TestUser, b: TestUser) => {
  expect(await acceptRequest(b, await requestTo(a, b))).toBe("accepted");
};
const EMPTY = { incoming: [], outgoing: [], contacts: [], blocked: [] };

describe("requests", () => {
  it("shows the receiver the sender's name and phone, and the sender only the number", async () => {
    const [a, b] = [await newUser("Amal"), await newUser("Basim")];

    const id = await requestTo(a, b);

    expect((await overview(b)).incoming).toEqual([{ id, name: "Amal", phone: a.phone, email: null }]);
    expect((await overview(a)).outgoing).toEqual([{ id, phone: b.phone }]);
    expect(await areContacts(a.id, b.id)).toBe(false);
  });

  it("waits for a number without an account and appears at sign-up", async () => {
    const a = await newUser("Amal");
    const phone = randomPhone();
    expect(await addContact(a, phone)).toBe("sent");

    const late = await newUser("Late", phone);

    const [row] = (await overview(late)).incoming;
    expect(row).toMatchObject({ name: "Amal", phone: a.phone });
    expect(await acceptRequest(late, row.id)).toBe("accepted");
    expect(await areContacts(late.id, a.id)).toBe(true);
  });

  it("makes mutual contacts once, listed for both", async () => {
    const [a, b] = [await newUser("Amal"), await newUser("Basim")];

    await befriend(a, b);

    expect(await areContacts(a.id, b.id)).toBe(true);
    expect(await areContacts(b.id, a.id)).toBe(true);
    expect(await areContacts(a.id.toUpperCase(), b.id)).toBe(true);
    expect(await listContacts(a.id)).toEqual([{ id: b.id, name: "Basim", phone: b.phone, email: null }]);
    expect(await listContacts(b.id)).toEqual([{ id: a.id, name: "Amal", phone: a.phone, email: null }]);
    expect(await contactRows(a.id, b.id)).toBe(1);
    expect((await overview(a)).outgoing).toEqual([]);
    expect((await overview(b)).incoming).toEqual([]);
  });

  it("answers false for unrelated or malformed IDs", async () => {
    const a = await newUser();
    expect(await areContacts(a.id, a.id)).toBe(false);
    expect(await areContacts(a.id, "nope")).toBe(false);
    expect(await areContacts("", a.id)).toBe(false);
    expect(await listContacts(a.id)).toEqual([]);
  });

  it("refuses your own number, duplicates and existing contacts", async () => {
    const [a, b] = [await newUser(), await newUser()];
    expect(await addContact(a, a.phone)).toBe("self");
    expect(await addContact(a, b.phone)).toBe("sent");
    expect(await addContact(a, b.phone)).toBe("alreadySent");
    expect((await overview(a)).outgoing).toHaveLength(1);

    await acceptRequest(b, (await overview(b)).incoming[0].id);

    expect(await addContact(a, b.phone)).toBe("alreadyContact");
    expect(await addContact(b, a.phone)).toBe("alreadyContact");
    expect((await overview(a)).outgoing).toEqual([]);
  });

  it("turns two visible requests into a contact", async () => {
    const [a, b] = [await newUser(), await newUser()];
    await requestTo(a, b);

    expect(await addContact(b, a.phone)).toBe("nowContacts");

    expect(await contactRows(a.id, b.id)).toBe(1);
    expect(await getPrisma().contactRequest.count({ where: { senderId: { in: [a.id, b.id] } } })).toBe(0);
  });

  it("does not turn a declined request into a contact when the decliner asks later", async () => {
    const [a, b] = [await newUser(), await newUser()];
    expect(await declineRequest(b, await requestTo(a, b))).toBe("declined");

    expect(await addContact(b, a.phone)).toBe("sent");

    expect(await areContacts(a.id, b.id)).toBe(false);
    expect((await overview(a)).incoming.map((r) => r.phone)).toEqual([b.phone]);
  });

  it("hides a declined request from the receiver only", async () => {
    const [a, b] = [await newUser(), await newUser()];
    const id = await requestTo(a, b);

    expect(await declineRequest(b, id)).toBe("declined");
    expect(await declineRequest(b, id)).toBe("declined");

    expect((await overview(b)).incoming).toEqual([]);
    expect((await overview(a)).outgoing).toEqual([{ id, phone: b.phone }]);
    expect(await acceptRequest(b, id)).toBe("notFound");
    expect(await blockSender(b, id)).toBe("notFound");
    expect(await addContact(a, b.phone)).toBe("alreadySent");
  });

  it("can be cancelled, and sent again after a decline", async () => {
    const [a, b] = [await newUser(), await newUser()];
    const id = await requestTo(a, b);
    await declineRequest(b, id);

    expect(await cancelRequest(a, id)).toBe("cancelled");
    expect(await cancelRequest(a, id)).toBe("notFound");
    expect((await overview(a)).outgoing).toEqual([]);

    await requestTo(a, b);
  });
});

describe("remove and block", () => {
  it("removes for both, finds nothing the second time, and allows asking again", async () => {
    const [a, b] = [await newUser(), await newUser()];
    await befriend(a, b);

    expect(await removeContact(b, a.id)).toBe("removed");
    expect(await removeContact(b, a.id)).toBe("notFound");
    expect(await removeContact(a, b.id)).toBe("notFound");

    expect(await listContacts(a.id)).toEqual([]);
    expect(await areContacts(a.id, b.id)).toBe(false);
    await befriend(a, b);
  });

  it("blocks a contact, stops new requests appearing and does not restore", async () => {
    const [a, b] = [await newUser("Amal"), await newUser("Basim")];
    await befriend(a, b);

    expect(await blockContact(b, a.id)).toBe("blocked");
    expect(await blockContact(b, a.id)).toBe("blocked");

    expect(await areContacts(a.id, b.id)).toBe(false);
    expect((await overview(b)).blocked).toEqual([{ id: a.id, name: "Amal", phone: a.phone, email: null }]);
    expect(await overview(a)).toEqual(EMPTY);
    expect(await addContact(a, b.phone)).toBe("sent");
    expect((await overview(b)).incoming).toEqual([]);
    expect(await addContact(b, a.phone)).toBe("blockedByYou");

    expect(await unblock(b, a.id)).toBe("unblocked");
    expect(await unblock(b, a.id)).toBe("notFound");

    expect((await overview(b)).blocked).toEqual([]);
    expect((await overview(b)).incoming).toEqual([]);
    expect(await areContacts(a.id, b.id)).toBe(false);
  });

  it("blocks a sender, hiding the request but leaving it waiting for them", async () => {
    const [a, b] = [await newUser(), await newUser()];
    const id = await requestTo(a, b);

    expect(await blockSender(b, id)).toBe("blocked");
    expect(await blockSender(b, id)).toBe("blocked");

    expect((await overview(b)).incoming).toEqual([]);
    expect((await overview(a)).outgoing).toEqual([{ id, phone: b.phone }]);
    expect(await acceptRequest(b, id)).toBe("notFound");

    await unblock(b, a.id);
    expect((await overview(b)).incoming).toEqual([]);
    expect(await acceptRequest(b, id)).toBe("notFound");
  });

  it("removes the blocker's own waiting request to the blocked person", async () => {
    const [a, b] = [await newUser(), await newUser()];
    // Both requests can only coexist when one was declined first.
    await declineRequest(b, await requestTo(a, b));
    const theirs = await requestTo(b, a);

    expect(await blockSender(a, theirs)).toBe("blocked");

    expect((await overview(a)).outgoing).toEqual([]);
    expect((await overview(a)).incoming).toEqual([]);
  });

  it("does not let someone block, or reveal, a stranger by user ID", async () => {
    const [a, b] = [await newUser(), await newUser()];
    expect(await blockContact(a, b.id)).toBe("notFound");
    expect(await blockContact(a, a.id)).toBe("notFound");
    expect((await overview(a)).blocked).toEqual([]);
  });
});

describe("IDs of other people", () => {
  it("are not found for every request action and change nothing", async () => {
    const [a, b, stranger] = [await newUser(), await newUser(), await newUser()];
    const id = await requestTo(a, b);

    for (const me of [stranger, a]) {
      expect(await acceptRequest(me, id)).toBe("notFound");
      expect(await declineRequest(me, id)).toBe("notFound");
      expect(await blockSender(me, id)).toBe("notFound");
    }
    for (const me of [stranger, b]) expect(await cancelRequest(me, id)).toBe("notFound");

    expect((await overview(b)).incoming.map((r) => r.id)).toEqual([id]);
    expect(await areContacts(a.id, b.id)).toBe(false);
  });

  it("do not let a stranger change a pair", async () => {
    const [a, b, stranger] = [await newUser(), await newUser(), await newUser()];
    await befriend(a, b);

    for (const id of [a.id, b.id, crypto.randomUUID()]) {
      expect(await removeContact(stranger, id), id).toBe("notFound");
      expect(await blockContact(stranger, id), id).toBe("notFound");
      expect(await unblock(stranger, id), id).toBe("notFound");
    }

    expect(await areContacts(a.id, b.id)).toBe(true);
  });

  it("answer the same as unknown IDs for someone else's block, which stays", async () => {
    const [a, b, stranger] = [await newUser(), await newUser(), await newUser()];
    await befriend(a, b);
    expect(await blockContact(a, b.id)).toBe("blocked");

    // The blocked person cannot lift it either.
    for (const me of [stranger, b]) {
      for (const id of [a.id, b.id, crypto.randomUUID()]) {
        expect(await unblock(me, id), id).toBe("notFound");
        expect(await removeContact(me, id), id).toBe("notFound");
      }
    }

    expect((await overview(a)).blocked.map((row) => row.id)).toEqual([b.id]);
  });

  it("treats malformed and unknown IDs as not found", async () => {
    const me = await newUser();
    for (const id of ["", "x", "1' OR '1'='1", crypto.randomUUID()]) {
      for (const act of [acceptRequest, declineRequest, blockSender, cancelRequest, removeContact, blockContact]) {
        expect(await act(me, id), `${act.name} ${id}`).toBe("notFound");
      }
    }
    for (const id of ["", "x", "1' OR '1'='1", crypto.randomUUID()]) {
      expect(await unblock(me, id), `unblock ${id}`).toBe("notFound");
    }
  });
});

describe("database rules", () => {
  it("cannot hold a second or self contact, a duplicate request or a self block", async () => {
    const [a, b] = [await newUser(), await newUser()];
    const [userAId, userBId] = [a.id, b.id].sort();
    const db = getPrisma();
    await db.contact.create({ data: { userAId, userBId } });
    await expect(db.contact.create({ data: { userAId, userBId } })).rejects.toThrow();
    await expect(db.contact.create({ data: { userAId: userBId, userBId: userAId } })).rejects.toThrow();
    await expect(db.contact.create({ data: { userAId, userBId: userAId } })).rejects.toThrow();
    await db.contactRequest.create({ data: { senderId: a.id, phone: b.phone } });
    await expect(db.contactRequest.create({ data: { senderId: a.id, phone: b.phone } })).rejects.toThrow();
    await expect(db.block.create({ data: { blockerId: a.id, blockedId: a.id } })).rejects.toThrow();
  });
});
