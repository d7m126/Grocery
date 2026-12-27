// Accounts without a phone number: nothing that is looked up by number may match
// them, or match for them.
import { afterAll, describe, expect, it } from "vitest";

import { waitingCounts } from "@/alerts/counts";
import {
  acceptRequest,
  addContact,
  blockContact,
  blockSender,
  cancelRequest,
  contactsOverview,
  declineRequest,
  listContacts,
  lockKey,
  MAX_REQUESTS_PER_DAY,
  removeContact,
  sentTo,
  unblock,
} from "@/contacts/contacts";
import { acceptInvite, householdOf, invite } from "@/household/household";
import { getPrisma } from "@/lib/prisma";
import { sendList } from "@/sending/sent";

import { randomPhone } from "./auth-helpers";
import { contactRows, newGoogleUser, newUser, type TestUser } from "./contacts-helpers";
import { create, sharedList } from "./household-helpers";
import { befriend, listWith, rowsBetween, sending } from "./sending-helpers";
import { resetSharedClient } from "./test-database";

afterAll(resetSharedClient);

/** A request from one new phone account to another, which is nobody else's. */
async function otherPeoplesRequest() {
  const sender = await newUser("Sender");
  const recipient = await newUser("Recipient");
  expect(await addContact(sender, recipient.phone)).toBe("sent");
  const row = await getPrisma().contactRequest.findFirstOrThrow({ where: { senderId: sender.id } });
  return { sender, recipient, id: row.id };
}

const requestsOf = (senderId: string) =>
  getPrisma().contactRequest.findMany({ where: { senderId } });

/** A Google account and a phone account that are contacts, by the only way there is. */
async function mixed() {
  const googler = await newGoogleUser("Googler");
  const caller = await newUser("Caller");
  expect(await addContact(googler, caller.phone)).toBe("sent");
  const [{ id }] = (await contactsOverview(caller)).incoming;
  expect(await acceptRequest(caller, id)).toBe("accepted");
  return { googler, caller };
}

describe("no number", () => {
  it("matches no request", () => {
    expect(sentTo(null)).toEqual({ phone: { in: [] } });
    expect(sentTo("+966501234567")).toEqual({ phone: { in: ["+966501234567"] } });
  });

  it("is locked by the user's ID", () => {
    expect(lockKey({ id: "me", phone: null })).toBe("me");
    expect(lockKey({ id: "me", phone: "+966501234567" })).toBe("+966501234567");
  });

  it("sees and counts no request of others", async () => {
    await otherPeoplesRequest();
    const googler = await newGoogleUser();

    expect((await contactsOverview(googler)).incoming).toEqual([]);
    expect(await waitingCounts(googler)).toEqual({ inbox: 0, household: 0, profile: 0 });
  });

  it.each([
    ["accept", acceptRequest],
    ["decline", declineRequest],
    ["block the sender of", blockSender],
    ["cancel", cancelRequest],
  ])("cannot %s another's request", async (_name, act) => {
    const { sender, id } = await otherPeoplesRequest();
    const googler = await newGoogleUser();

    expect(await act(googler, id)).toBe("notFound");

    expect(await requestsOf(sender.id)).toMatchObject([{ id, hiddenAt: null }]);
    expect((await contactsOverview(googler)).blocked).toEqual([]);
    expect(await listContacts(googler.id)).toEqual([]);
  });

  it("leaves others' requests alone when contacts are made, blocked and removed", async () => {
    const { sender, recipient, id } = await otherPeoplesRequest();
    const { googler, caller } = await mixed();

    expect(await blockContact(caller, googler.id)).toBe("blocked");
    expect(await unblock(caller, googler.id)).toBe("unblocked");

    expect(await requestsOf(sender.id)).toMatchObject([{ id, hiddenAt: null }]);
    expect((await contactsOverview(recipient)).incoming).toHaveLength(1);
  });

  it("is not hidden or withdrawn by a Google user blocking someone", async () => {
    const { sender, id } = await otherPeoplesRequest();
    const { googler, caller } = await mixed();

    expect(await blockContact(googler, caller.id)).toBe("blocked");

    expect(await requestsOf(sender.id)).toMatchObject([{ id, hiddenAt: null }]);
    expect((await contactsOverview(googler)).blocked).toMatchObject([
      { id: caller.id, phone: caller.phone, email: null },
    ]);
  });
});

describe("a Google account and contacts", () => {
  it("sends a request, is shown with its email, and becomes a contact", async () => {
    const googler = await newGoogleUser("Googler");
    const caller = await newUser("Caller");

    expect(await addContact(googler, caller.phone)).toBe("sent");
    expect(await addContact(googler, caller.phone)).toBe("alreadySent");
    expect((await contactsOverview(caller)).incoming).toMatchObject([
      { name: "Googler", phone: null, email: googler.email },
    ]);
    expect((await waitingCounts(caller)).profile).toBe(1);

    const [{ id }] = (await contactsOverview(caller)).incoming;
    expect(await acceptRequest(caller, id)).toBe("accepted");

    expect(await contactRows(googler.id, caller.id)).toBe(1);
    expect(await listContacts(caller.id)).toEqual([
      { id: googler.id, name: "Googler", phone: null, email: googler.email },
    ]);
    expect(await listContacts(googler.id)).toEqual([
      { id: caller.id, name: "Caller", phone: caller.phone, email: null },
    ]);
    expect(await requestsOf(googler.id)).toEqual([]);
  });

  it("can have its request declined, or cancel it", async () => {
    const googler = await newGoogleUser();
    const caller = await newUser();
    expect(await addContact(googler, caller.phone)).toBe("sent");
    const [incoming] = (await contactsOverview(caller)).incoming;
    expect(await declineRequest(caller, incoming.id)).toBe("declined");

    const number = randomPhone();
    expect(await addContact(googler, number)).toBe("sent");
    const mine = (await contactsOverview(googler)).outgoing.find((row) => row.phone === number)!;
    expect(await cancelRequest(googler, mine.id)).toBe("cancelled");
  });

  it("can remove a contact, and be removed", async () => {
    const first = await mixed();
    expect(await removeContact(first.googler, first.caller.id)).toBe("removed");
    const second = await mixed();
    expect(await removeContact(second.caller, second.googler.id)).toBe("removed");
    expect(await contactRows(second.googler.id, second.caller.id)).toBe(0);
  });

  it("has the same daily limit of requests, also for calls at the same time", async () => {
    const googler = await newGoogleUser();
    const results = await Promise.all(
      Array.from({ length: MAX_REQUESTS_PER_DAY + 5 }, () => addContact(googler, randomPhone())),
    );

    expect(results.filter((r) => r === "sent")).toHaveLength(MAX_REQUESTS_PER_DAY);
    expect(results.filter((r) => r === "dailyLimit")).toHaveLength(5);
    // Another Google account has a limit of its own.
    expect(await addContact(await newGoogleUser(), randomPhone())).toBe("sent");
  });
});

describe("a Google account, households and lists", () => {
  async function withGuest(owner: TestUser | Awaited<ReturnType<typeof newGoogleUser>>, guest: typeof owner) {
    await befriend(owner as TestUser, guest as TestUser);
    const householdId = await create(owner as TestUser);
    expect(await invite(owner, householdId, guest.id, crypto.randomUUID())).toBe("invited");
    const { id } = await getPrisma().householdInvite.findFirstOrThrow({ where: { recipientId: guest.id } });
    expect((await waitingCounts(guest)).household).toBe(1);
    expect(await acceptInvite(guest, id, householdId)).toBe("accepted");
    expect(await householdOf(guest.id)).toBe(householdId);
    return householdId;
  }

  it("can invite a phone account, and be invited by one", async () => {
    await withGuest(await newGoogleUser(), await newUser());
    await withGuest(await newUser(), await newGoogleUser());
    await withGuest(await newGoogleUser(), await newGoogleUser());
  });

  it("can share a list in a household", async () => {
    const googler = await newGoogleUser();
    const householdId = await create(googler as unknown as TestUser);
    expect(await sharedList(googler as unknown as TestUser, householdId)).toBeTruthy();
  });

  it("can send lists to a phone account and to another Google account, and get them", async () => {
    const googler = await newGoogleUser();
    const caller = await newUser();
    const second = await newGoogleUser();
    await befriend(googler as unknown as TestUser, caller);
    await befriend(googler as unknown as TestUser, second as unknown as TestUser);
    const listId = await listWith(googler as unknown as TestUser);

    expect(await sendList(googler, listId, [caller.id, second.id], crypto.randomUUID())).toBe("sent");

    expect(await rowsBetween(googler.id, caller.id)).toHaveLength(1);
    expect(await rowsBetween(googler.id, second.id)).toHaveLength(1);
    expect((await waitingCounts(second)).inbox).toBe(1);

    const { me, listId: theirs } = await sending(0);
    await befriend(me, second as unknown as TestUser);
    expect(await sendList(me, theirs, [second.id], crypto.randomUUID())).toBe("sent");
    expect((await waitingCounts(second)).inbox).toBe(2);
  });
});
