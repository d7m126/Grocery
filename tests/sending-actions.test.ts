import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { startSession } from "@/auth/session";
import { contactsAction } from "@/contacts/actions";
import { getPrisma } from "@/lib/prisma";
import { sendAction, sentAction } from "@/sending/actions";
import { acceptList, cancelList, declineList, listInbox, listSent } from "@/sending/sent";
import { finishList, reopenList } from "@/sending/shopping";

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
async function press(me: TestUser, intent: string, id: string, open?: string) {
  await signedIn(me);
  const data = button(intent, id);
  if (open) data.set("open", open);
  try {
    const state = await sentAction({ id: 0 }, data);
    return state.done ?? state.error;
  } catch (thrown) {
    return (thrown as { digest: string }).digest.split(";")[2];
  }
}
const redirectTo = (path: string) => ({ digest: expect.stringContaining(`;${path};`) });

describe("the send form", () => {
  it("goes to the Sent page, naming who got it, on success", async () => {
    const { me, others, listId } = await sending(2);
    // The ids in lower case, however they were posted.
    const path = `/sent/done?to=${others[0].id}&to=${others[1].id}`;
    await expect(
      submit(me, listId, [others[0].id.toUpperCase(), others[1].id]),
    ).rejects.toMatchObject(redirectTo(path));
    expect(revalidated).toEqual(["/"]);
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
    expect(revalidated).toEqual(["/", "/inbox", `/inbox/list/${id}`]);
    expect(await press(them, "decline", id)).toBe("answered");
    expect(await press(me, "cancel", id)).toBe("answered");
    // Accepted and not finished: it was on the Lists page.
    expect(await press(them, "remove", id)).toBe("/?note=removed");
    expect(await press(me, "clear", id)).toBe("/?note=removed");
    expect(await row(id)).toBeNull();

    const next = await oneSent();
    expect(await press(next.them, "decline", next.id)).toBe("/?note=declined");
    const last = await oneSent();
    expect(await press(last.me, "cancel", last.id)).toBe("/?note=cancelled");
    expect(await press(last.them, "accept", last.id)).toBe("/?note=gone");
  });

  it("answers foreign, unknown and malformed IDs identically for every button", async () => {
    const { me, them, id } = await oneSent();
    const stranger = await newUser();
    for (const intent of ["accept", "decline", "remove", "cancel", "clear"]) {
      for (const target of [id, crypto.randomUUID(), "nonsense"]) {
        expect(await press(stranger, intent, target), `${intent} ${target}`).toBe("/?note=gone");
      }
    }
    // Each on the wrong side.
    for (const intent of ["accept", "decline", "remove"]) expect(await press(me, intent, id)).toBe("/?note=gone");
    for (const intent of ["cancel", "clear"]) expect(await press(them, intent, id)).toBe("/?note=gone");
    for (const intent of ["", "nope", "__proto__", "toString"]) {
      expect(await press(them, intent, id), intent).toBe("unavailable");
    }
    expect((await row(id))!.status).toBe("waiting");
  });

  it.each(["unfinished", "finished", "reopened", "declined"])(
    "goes back to where an %s list was after removing it, on either side",
    async (state) => {
      for (const order of [["remove", "clear"], ["clear", "remove"]]) {
        const { me, them, id } = await oneSent();
        if (state === "declined") await declineList(them.id, id);
        else await acceptList(them.id, id);
        if (state === "finished" || state === "reopened") expect(await finishList(them.id, id, 1)).toBe("finished");
        if (state === "reopened") expect(await reopenList(them.id, id)).toBe("reopened");
        const past = state === "finished" || state === "declined";
        for (const intent of order) {
          revalidated.length = 0;
          const history = intent === "remove" ? "/inbox" : "/sent";
          expect(await press(intent === "remove" ? them : me, intent, id), intent).toBe(
            `${past ? history : "/"}?note=removed`,
          );
          expect(revalidated).toEqual(["/", history]);
        }
        expect(await row(id)).toBeNull();
      }
    },
  );

  it("opens the list after accepting with the tick, also when pressed twice", async () => {
    const { them, id } = await oneSent();
    for (let i = 0; i < 2; i++) {
      revalidated.length = 0;
      expect(await press(them, "accept", id, "1")).toBe(`/inbox/list/${id}`);
      expect(revalidated).toEqual(["/", "/inbox", `/inbox/list/${id}`]);
    }
    expect((await row(id))!.status).toBe("accepted");
  });

  it("says that a list was already answered, and does not open a declined one", async () => {
    const { them, id } = await oneSent();
    expect(await press(them, "decline", id)).toBe("/?note=declined");
    expect(await press(them, "accept", id, "1")).toBe("answered");
    expect(await press(them, "accept", id)).toBe("answered");
    expect((await row(id))!.status).toBe("declined");

    const other = await oneSent();
    await acceptList(other.them.id, other.id);
    expect(await press(other.them, "decline", other.id)).toBe("answered");
    expect((await row(other.id))!.status).toBe("accepted");
  });

  it.each(["accept", "decline"])("%s pressed while the sender cancels: one wins and it is said", async (intent) => {
    for (let i = 0; i < 8; i++) {
      const { me, them, id } = await oneSent();
      await signedIn(them);
      const data = button(intent, id);
      if (intent === "accept") data.set("open", "1");
      const answer = () =>
        sentAction({ id: 0 }, data).then(
          (state) => state.error,
          (thrown: { digest: string }) => thrown.digest.split(";")[2],
        );
      const cancel = () => cancelList(me.id, id);
      const [first, second] = i % 2 ? [cancel, answer] : [answer, cancel];
      const results = await Promise.all([first(), second()]);
      const [said, cancelled] = i % 2 ? results.reverse() : results;
      const left = await row(id);
      if (left) {
        expect(left.status).toBe(intent === "accept" ? "accepted" : "declined");
        expect(said).toBe(intent === "accept" ? `/inbox/list/${id}` : "/?note=declined");
        expect(cancelled).toBe("answered");
      } else {
        expect(said).toBe("/?note=gone");
        expect(cancelled).toBe("cancelled");
      }
    }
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
    // The declined one stays with the recipient too.
    expect((await listInbox(s.b.id)).map((r) => r.id)).toEqual([s.accepted, s.declined]);
    expect((await listSent(s.a.id)).map((r) => r.id)).toEqual(
      expect.arrayContaining([s.declined]),
    );
    // Declined stays with both; the one to someone else is untouched.
    expect(await listSent(s.a.id)).toHaveLength(2);
    expect(await listInbox(s.c.id)).toHaveLength(1);
    expect(await listSent(s.b.id)).toEqual([]);
    expect(await press(s.b, "accept", s.waiting)).toBe("/?note=gone");
    expect(await press(s.a, "cancel", s.waiting)).toBe("/?note=gone");

    // No hint about which of the two happened, and nothing more can be sent.
    expect(await submit(s.a, s.listId, [s.b.id])).toMatchObject({ error: "notContact" });
    // The recipient can still remove what stayed, which deletes it.
    expect(await press(s.b, "remove", s.accepted)).toBe("/?note=removed");
    expect(await row(s.accepted)).toBeNull();
    // A declined one needs both to remove it, also without the contact.
    expect(await press(s.b, "remove", s.declined)).toBe("/inbox?note=removed");
    expect(await row(s.declined)).not.toBeNull();
    expect(await press(s.a, "clear", s.declined)).toBe("/sent?note=removed");
    expect(await row(s.declined)).toBeNull();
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
