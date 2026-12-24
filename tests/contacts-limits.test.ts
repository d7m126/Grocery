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
  MAX_CONTACTS,
  MAX_REQUESTS_PER_DAY,
} from "@/contacts/contacts";
import { getPrisma } from "@/lib/prisma";

import { randomPhone } from "./auth-helpers";
import { contactRows, fillContacts, newUser } from "./contacts-helpers";
import { resetSharedClient } from "./test-database";

afterAll(resetSharedClient);

const HOUR = 60 * 60_000;
const times = <T>(n: number, work: (i: number) => Promise<T>) =>
  Promise.all(Array.from({ length: n }, (_, i) => work(i)));
const tally = (values: string[]) =>
  values.reduce<Record<string, number>>((all, v) => ({ ...all, [v]: (all[v] ?? 0) + 1 }), {});
const ageLog = (senderId: string, ms: number) =>
  getPrisma().contactRequestLog.updateMany({
    where: { senderId },
    data: { createdAt: new Date(Date.now() - ms) },
  });

describe("daily limit", () => {
  it("is 20 in a rolling 24 hours, and cancelling does not give any back", async () => {
    expect(MAX_REQUESTS_PER_DAY).toBe(20);
    const me = await newUser();
    for (let i = 0; i < 20; i++) expect(await addContact(me, randomPhone())).toBe("sent");
    expect(await addContact(me, randomPhone())).toBe("dailyLimit");

    for (const { id } of (await contactsOverview(me)).outgoing) await cancelRequest(me, id);
    expect(await addContact(me, randomPhone())).toBe("dailyLimit");

    await ageLog(me.id, 23 * HOUR);
    expect(await addContact(me, randomPhone())).toBe("dailyLimit");
    await ageLog(me.id, 24 * HOUR + 1000);
    expect(await addContact(me, randomPhone())).toBe("sent");
  });

  it("holds in parallel", async () => {
    const me = await newUser();

    const results = await times(30, () => addContact(me, randomPhone()));

    expect(tally(results)).toEqual({ sent: 20, dailyLimit: 10 });
    expect((await contactsOverview(me)).outgoing).toHaveLength(20);
  });

  it("is not used up by refused requests", async () => {
    const me = await newUser();
    const phone = randomPhone();
    await addContact(me, phone);
    for (let i = 0; i < 25; i++) expect(await addContact(me, phone)).toBe("alreadySent");
    expect(await addContact(me, me.phone)).toBe("self");
    expect(await getPrisma().contactRequestLog.count({ where: { senderId: me.id } })).toBe(1);
  });
});

describe("contact limit", () => {
  it("stops sending, accepting and being accepted at 500", async () => {
    expect(MAX_CONTACTS).toBe(500);
    const [full, other, third] = [await newUser(), await newUser(), await newUser()];
    await addContact(other, full.phone);
    await addContact(full, third.phone);
    await fillContacts(full.id, 500);

    expect(await addContact(full, randomPhone())).toBe("contactLimit");
    const [incoming] = (await contactsOverview(full)).incoming;
    expect(await acceptRequest(full, incoming.id)).toBe("contactLimit");
    expect(await addContact(full, other.phone)).toBe("contactLimit");
    const [toThird] = (await contactsOverview(third)).incoming;
    expect(await acceptRequest(third, toThird.id)).toBe("cannotAccept");
    expect(await addContact(third, full.phone)).toBe("cannotAccept");
    expect(await listContacts(full.id)).toHaveLength(500);
  });

  it("holds when two requests are accepted in parallel at 499", async () => {
    const me = await newUser();
    for (const sender of [await newUser(), await newUser()]) await addContact(sender, me.phone);
    await fillContacts(me.id, 499);
    const { incoming } = await contactsOverview(me);

    const results = await Promise.all(incoming.map(({ id }) => acceptRequest(me, id)));

    expect(tally(results)).toEqual({ accepted: 1, contactLimit: 1 });
    expect(await listContacts(me.id)).toHaveLength(500);
  });

  it("holds when two people accept the same nearly full sender in parallel", async () => {
    const sender = await newUser();
    const receivers = [await newUser(), await newUser()];
    for (const receiver of receivers) await addContact(sender, receiver.phone);
    await fillContacts(sender.id, 499);

    const results = await Promise.all(
      receivers.map(async (me) => acceptRequest(me, (await contactsOverview(me)).incoming[0].id)),
    );

    expect(tally(results)).toEqual({ accepted: 1, cannotAccept: 1 });
    expect(await listContacts(sender.id)).toHaveLength(500);
  });
});

describe("parallel changes", () => {
  it("keeps one request when the same number is added many times", async () => {
    const me = await newUser();
    const phone = randomPhone();

    const results = await times(10, () => addContact(me, phone));

    expect(tally(results)).toEqual({ sent: 1, alreadySent: 9 });
    expect(await getPrisma().contactRequestLog.count({ where: { senderId: me.id } })).toBe(1);
  });

  it("makes one contact when two people add each other at once", async () => {
    for (let round = 0; round < 5; round++) {
      const [a, b] = [await newUser(), await newUser()];

      const results = await Promise.all([addContact(a, b.phone), addContact(b, a.phone)]);

      expect(results.sort()).toEqual(["nowContacts", "sent"]);
      expect(await contactRows(a.id, b.id)).toBe(1);
      expect((await contactsOverview(a)).outgoing).toEqual([]);
      expect((await contactsOverview(b)).outgoing).toEqual([]);
    }
  });

  it("accepts once however often it is pressed", async () => {
    const [a, b] = [await newUser(), await newUser()];
    await addContact(a, b.phone);
    const [{ id }] = (await contactsOverview(b)).incoming;

    const results = await times(6, () => acceptRequest(b, id));

    expect(tally(results)).toEqual({ accepted: 1, notFound: 5 });
    expect(await contactRows(a.id, b.id)).toBe(1);
  });

  it.each([
    ["cancel", (a: Parameters<typeof cancelRequest>[0], _b: typeof a, id: string) => cancelRequest(a, id)],
    ["decline", (_a: Parameters<typeof cancelRequest>[0], b: typeof _a, id: string) => declineRequest(b, id)],
    ["block", (_a: Parameters<typeof cancelRequest>[0], b: typeof _a, id: string) => blockSender(b, id)],
  ])("stays consistent when accept races %s", async (kind, rival) => {
    for (let round = 0; round < 6; round++) {
      const [a, b] = [await newUser(), await newUser()];
      await addContact(a, b.phone);
      const [{ id }] = (await contactsOverview(b)).incoming;

      const [accepted, other] = await Promise.all([acceptRequest(b, id), rival(a, b, id)]);

      const contacts = await areContacts(a.id, b.id);
      // Block also applies when the request was accepted first: it is then not found.
      expect(contacts, `${accepted} / ${other}`).toBe(accepted === "accepted");
      expect(accepted === "accepted").toBe(other === "notFound");
      expect((await contactsOverview(b)).incoming, kind).toEqual([]);
    }
  });

  it("never leaves a contact or a visible request after block races add", async () => {
    for (let round = 0; round < 6; round++) {
      const [a, b] = [await newUser(), await newUser()];
      await addContact(a, b.phone);
      await acceptRequest(b, (await contactsOverview(b)).incoming[0].id);

      await Promise.all([blockContact(b, a.id), addContact(a, b.phone), addContact(a, b.phone)]);

      expect(await areContacts(a.id, b.id)).toBe(false);
      expect((await contactsOverview(b)).incoming).toEqual([]);
    }
  });
});
