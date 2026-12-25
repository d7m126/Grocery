import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { startSession } from "@/auth/session";
import { contactsAction } from "@/contacts/actions";
import { getPrisma } from "@/lib/prisma";
import { sendAction, sentAction } from "@/sending/actions";
import { acceptList, declineList, listInbox, listSent } from "@/sending/sent";

import { fakeRequest, randomPhone } from "./auth-helpers";
import { newUser, type TestUser } from "./contacts-helpers";
import { newList } from "./lists-helpers";
import {
  befriend,
  fillLog,
  oneSent,
  row,
  rowsBetween,
  send,
  sending,
  sentBy,
} from "./sending-helpers";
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
afterEach(() => void vi.restoreAllMocks());
afterAll(resetSharedClient);

async function signedIn(me: TestUser) {
  request = fakeRequest();
  await startSession(me.id);
}
function sendForm(listId: string, to: string[], key: string = crypto.randomUUID()) {
  const data = new FormData();
  data.set("listId", listId);
  data.set("key", key);
  for (const id of to) data.append("to", id);
  return data;
}
function button(intent: string, id: string) {
  const data = new FormData();
  data.set("intent", intent);
  data.set("id", id);
  return data;
}
async function submit(me: TestUser, listId: string, to: string[], key?: string) {
  await signedIn(me);
  return sendAction({ id: 0, to: [] }, sendForm(listId, to, key));
}
/** The answer, or where it redirected to. */
async function press(me: TestUser, intent: string, id: string) {
  await signedIn(me);
  try {
    const state = await sentAction({ id: 0 }, button(intent, id));
    return state.done ?? state.error;
  } catch (thrown) {
    return (thrown as { digest: string }).digest.split(";")[2];
  }
}
const redirectTo = (path: string) => ({ digest: expect.stringContaining(`;${path};`) });

describe("the send form", () => {
  it("goes to the sent lists on success", async () => {
    const { me, others, listId } = await sending(2);
    await expect(submit(me, listId, others.map((u) => u.id))).rejects.toMatchObject(redirectTo("/sent?note=sent"));
    expect(revalidated).toEqual(["/sent"]);
    expect(await sentBy(me.id)).toBe(2);
  });

  it("says why nothing was sent and keeps the ticks, revalidating only the choices for a non-contact", async () => {
    const { me, others, listId } = await sending(2);
    const ids = others.map((u) => u.id);
    const empty = await newList(me.id);
    expect(await submit(me, listId, [])).toMatchObject({ error: "noRecipients", to: [] });
    expect(await submit(me, empty, ids)).toMatchObject({ error: "empty", to: ids });
    for (const list of [await newList(others[0].id), crypto.randomUUID(), "nonsense"]) {
      expect(await submit(me, list, ids), list).toMatchObject({ error: "listGone", to: ids });
    }
    const stranger = await newUser();
    expect(await submit(me, listId, [stranger.id])).toMatchObject({ error: "notContact" });

    for (let i = 0; i < 10; i++) await send(me, listId, [others[1]]);
    expect(await submit(me, listId, ids)).toMatchObject({ error: "waitingLimit", person: "Recipient 2", to: ids });
    await fillLog(me.id, 40);
    expect(await submit(me, listId, [ids[0]])).toMatchObject({ error: "dailyLimit" });
    expect(await sentBy(me.id)).toBe(10);
    // Only the stranger's: the person has to go from the choices.
    expect(revalidated).toEqual([`/lists/${listId}/send`]);
  });

  it("answers a database failure with a message", async () => {
    const { me, others, listId } = await sending();
    vi.spyOn(console, "error").mockImplementation(() => {});
    await signedIn(me);
    vi.spyOn(getPrisma().user, "findMany").mockRejectedValueOnce(new Error("down"));
    expect(await sendAction({ id: 0, to: [] }, sendForm(listId, [others[0].id]))).toMatchObject({
      error: "unavailable",
      to: [others[0].id],
    });
    expect(await sentBy(me.id)).toBe(0);
  });
});

describe("the buttons", () => {
  it("accepts in place, and leaves the page when the list is gone from view", async () => {
    const { me, them, id } = await oneSent();
    expect(await press(them, "accept", id)).toBe("accepted");
    expect(revalidated).toEqual(["/inbox", `/inbox/list/${id}`]);
    expect(await press(them, "decline", id)).toBe("answered");
    expect(await press(me, "cancel", id)).toBe("answered");
    expect(await press(them, "remove", id)).toBe("/inbox?note=removed");
    expect(await press(me, "clear", id)).toBe("/sent?note=removed");
    expect(await row(id)).toBeNull();

    const next = await oneSent();
    expect(await press(next.them, "decline", next.id)).toBe("/inbox?note=declined");
    const last = await oneSent();
    expect(await press(last.me, "cancel", last.id)).toBe("/sent?note=cancelled");
    expect(await press(last.them, "accept", last.id)).toBe("/inbox?note=gone");
  });

  it("answers foreign, unknown and malformed IDs identically for every button", async () => {
    const { me, them, id } = await oneSent();
    const stranger = await newUser();
    for (const intent of ["accept", "decline", "remove", "cancel", "clear"]) {
      const side = ["cancel", "clear"].includes(intent) ? "/sent" : "/inbox";
      for (const target of [id, crypto.randomUUID(), "nonsense"]) {
        expect(await press(stranger, intent, target), `${intent} ${target}`).toBe(`${side}?note=gone`);
      }
    }
    // Each on the wrong side.
    for (const intent of ["accept", "decline", "remove"]) expect(await press(me, intent, id)).toBe("/inbox?note=gone");
    for (const intent of ["cancel", "clear"]) expect(await press(them, intent, id)).toBe("/sent?note=gone");
    for (const intent of ["", "nope", "__proto__", "toString"]) {
      expect(await press(them, intent, id), intent).toBe("unavailable");
    }
    expect((await row(id))!.status).toBe("waiting");
  });

  it("handles repeated clicks", async () => {
    const { them, id } = await oneSent();
    await signedIn(them);
    const states = await Promise.all(
      Array.from({ length: 5 }, () => sentAction({ id: 0 }, button("accept", id))),
    );
    expect(states.map((s) => s.done)).toEqual(Array(5).fill("accepted"));
  });

  it("answers a database failure with a message", async () => {
    const { them, id } = await oneSent();
    vi.spyOn(console, "error").mockImplementation(() => {});
    await signedIn(them);
    vi.spyOn(getPrisma().sentList, "updateMany").mockRejectedValueOnce(new Error("down"));
    expect(await sentAction({ id: 0 }, button("accept", id))).toMatchObject({ error: "unavailable" });
    expect((await row(id))!.status).toBe("waiting");
  });

  it("sends signed-out and nameless users away without changing anything", async () => {
    const { me, others, listId } = await sending();
    await send(me, listId, others);
    const [{ id }] = await rowsBetween(me.id, others[0].id);
    const to = [others[0].id];
    const back = (path: string) => redirectTo(`/sign-in?next=${encodeURIComponent(path)}`);
    await expect(sendAction({ id: 0, to: [] }, sendForm(listId, to))).rejects.toMatchObject(back(`/lists/${listId}/send`));
    await expect(sentAction({ id: 0 }, button("accept", id))).rejects.toMatchObject(back(`/inbox/list/${id}`));
    await expect(sentAction({ id: 0 }, button("cancel", id))).rejects.toMatchObject(back(`/sent/${id}`));

    const nameless = await getPrisma().user.create({ data: { phone: randomPhone() } });
    await startSession(nameless.id);
    await expect(sentAction({ id: 0 }, button("accept", id))).rejects.toMatchObject(
      redirectTo(`/welcome?next=${encodeURIComponent(`/inbox/list/${id}`)}`),
    );
    expect((await row(id))!.status).toBe("waiting");
    expect(await sentBy(me.id)).toBe(1);
  });
});

describe("ending a contact through the contacts page", () => {
  async function contacts(me: TestUser, intent: string, id: string) {
    await signedIn(me);
    const data = button(intent, id);
    return contactsAction({ id: 0, country: "SA", phone: "" }, data);
  }

  /** Between a and b: one of each status from a, and a waiting one from b. */
  async function setUp() {
    const { me: a, others, listId } = await sending(2);
    const [b, c] = others;
    for (let i = 0; i < 4; i++) await send(a, listId, [b]);
    await send(a, listId, [c]);
    const [waiting, accepted, declined, removed] = (await rowsBetween(a.id, b.id)).map((r) => r.id);
    await acceptList(b.id, accepted);
    await declineList(b.id, declined);
    await acceptList(b.id, removed);
    await press(b, "remove", removed);
    const theirs = await newList(b.id);
    await getPrisma().listItem.create({ data: { listId: theirs, name: "Tea" } });
    await send(b, theirs, [a]);
    const [{ id: fromB }] = await rowsBetween(b.id, a.id);
    return { a, b, c, listId, waiting, accepted, declined, removed, fromB };
  }

  it.each([
    ["remove", "a"],
    ["remove", "b"],
    ["blockContact", "a"],
    ["blockContact", "b"],
  ] as const)("%s by %s withdraws waiting lists both ways", async (intent, by) => {
    const s = await setUp();
    const [actor, other] = by === "a" ? [s.a, s.b] : [s.b, s.a];
    expect(await contacts(actor, intent, other.id)).toMatchObject({ done: expect.any(String) });

    for (const id of [s.waiting, s.fromB, s.removed]) expect(await row(id), id).toBeNull();
    expect((await listInbox(s.b.id)).map((r) => r.id)).toEqual([s.accepted]);
    expect((await listSent(s.a.id)).map((r) => r.id)).toEqual(
      expect.arrayContaining([s.declined]),
    );
    // Declined stays with the sender; the one to someone else is untouched.
    expect(await listSent(s.a.id)).toHaveLength(2);
    expect(await listInbox(s.c.id)).toHaveLength(1);
    expect(await listSent(s.b.id)).toEqual([]);
    expect(await press(s.b, "accept", s.waiting)).toBe("/inbox?note=gone");
    expect(await press(s.a, "cancel", s.waiting)).toBe("/sent?note=gone");

    // No hint about which of the two happened, and nothing more can be sent.
    expect(await submit(s.a, s.listId, [s.b.id])).toMatchObject({ error: "notContact" });
    // The recipient can still remove what stayed, which deletes it.
    expect(await press(s.b, "remove", s.accepted)).toBe("/inbox?note=removed");
    expect(await row(s.accepted)).toBeNull();
  });

  it("unblocking and becoming contacts again brings nothing back", async () => {
    const s = await setUp();
    await contacts(s.a, "blockContact", s.b.id);
    await contacts(s.a, "unblock", s.b.id);
    await befriend(s.a, s.b);
    expect(await row(s.waiting)).toBeNull();
    expect((await listSent(s.a.id)).map((r) => r.id)).not.toContain(s.accepted);
  });
});
