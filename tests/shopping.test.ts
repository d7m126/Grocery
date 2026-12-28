import { NextRequest } from "next/server";
import { Client } from "pg";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET, POST } from "@/app/api/shopping/route";
import { startSession } from "@/auth/session";
import { removeContact, blockContact } from "@/contacts/contacts";
import { ar } from "@/i18n/messages/ar";
import { en } from "@/i18n/messages/en";
import { getPrisma } from "@/lib/prisma";
import { formatCount } from "@/lists/format";
import { shopAction } from "@/sending/actions";
import {
  acceptList,
  activeSent,
  declineList,
  getSentList,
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
import { listWith, row, rowsBetween, send, sending } from "./sending-helpers";
import { requireTestDatabaseUrl, resetSharedClient } from "./test-database";

let request = fakeRequest();
vi.mock("next/headers", () => ({
  cookies: async () => request.cookies,
  headers: async () => request.headers,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

beforeEach(() => {
  request = fakeRequest();
});
afterEach(() => void vi.restoreAllMocks());
afterAll(resetSharedClient);

/** A list of these items, sent and (unless told otherwise) accepted. */
async function received(names = ["Milk", "Eggs", "Bread"], accept = true) {
  const { me, others } = await sending();
  const them = others[0];
  const listId = await listWith(me, names);
  expect(await send(me, listId, [them])).toBe("sent");
  const [{ id }] = await rowsBetween(me.id, them.id);
  if (accept) expect(await acceptList(them.id, id)).toBe("accepted");
  const items = (await getPrisma().sentItem.findMany({
    where: { sentListId: id },
    orderBy: { position: "asc" },
  })).map((item) => item.id);
  return { me, them, id, items };
}

const marksOf = async (userId: string, id: string, side: "inbox" | "sent" = "inbox") =>
  (await getShopping(userId, id, side))?.marks;

async function signedIn(user: TestUser) {
  request = fakeRequest();
  await startSession(user.id);
}

const url = "http://localhost/api/shopping";
const get = async (query: string) => {
  const response = await GET(new NextRequest(`${url}?${query}`));
  expect(response.headers.get("cache-control")).toBe("no-store");
  return { status: response.status, body: await response.json() };
};
const post = async (body: unknown, type: string | null = "application/json") => {
  const response = await POST(
    new NextRequest(url, {
      method: "POST",
      headers: type === null ? {} : { "content-type": type },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
  return { status: response.status, body: await response.json() };
};
const body = (listId: unknown, itemId: unknown, more: Record<string, unknown> = {}) => ({
  listId,
  itemId,
  mark: "bought",
  client: crypto.randomUUID(),
  seq: 1,
  ...more,
});

/** What the server action answers: done, error, nothing, or where it redirects. */
async function press(intent: string, id: string, more: Record<string, string> = {}) {
  const data = new FormData();
  for (const [name, value] of Object.entries({ intent, id, ...more })) data.set(name, value);
  try {
    const state = await shopAction({ id: 0 }, data);
    return state.done ?? state.error ?? "";
  } catch (thrown) {
    return (thrown as { digest: string }).digest.split(";")[2];
  }
}

describe("marking", () => {
  it("sets bought, unavailable and nothing on one item, for both to read", async () => {
    const { me, them, id, items } = await received();
    const before = (await row(id))!.version;

    expect(await markItem(them.id, id, items[0], "bought")).toEqual({ version: before + 1 });
    await markItem(them.id, id, items[1], "unavailable");
    const expected = { [items[0]]: "bought", [items[1]]: "unavailable" };
    expect(await marksOf(them.id, id)).toEqual(expected);
    expect(await marksOf(me.id, id, "sent")).toEqual(expected);

    await markItem(them.id, id, items[0], null);
    expect(await marksOf(them.id, id)).toEqual({ [items[1]]: "unavailable" });
    expect((await getSentList(them.id, id, "inbox"))!.items.map((i) => i.id)).toEqual(items);
  });

  it("is refused while waiting, after declining and after finishing", async () => {
    const waiting = await received(["Milk"], false);
    expect(await markItem(waiting.them.id, waiting.id, waiting.items[0], "bought")).toBe("gone");
    expect(await finishList(waiting.them.id, waiting.id, 100)).toBe("gone");
    expect(await reopenList(waiting.them.id, waiting.id)).toBe("gone");

    await declineList(waiting.them.id, waiting.id);
    expect(await markItem(waiting.them.id, waiting.id, waiting.items[0], "bought")).toBe("gone");
    expect(await finishList(waiting.them.id, waiting.id, 100)).toBe("gone");
    expect((await row(waiting.id))!.finishedAt).toBeNull();
    expect((await getPrisma().sentItem.findUnique({ where: { id: waiting.items[0] } }))!.mark).toBeNull();

    const done = await received(["Milk"]);
    await markItem(done.them.id, done.id, done.items[0], "bought");
    expect(await finishList(done.them.id, done.id, 0)).toBe("finished");
    expect(await markItem(done.them.id, done.id, done.items[0], null)).toEqual({
      finishedVersion: (await row(done.id))!.version,
    });
    expect(await marksOf(done.them.id, done.id)).toEqual({ [done.items[0]]: "bought" });
  });

  it("refuses an item of another list, and unknown or malformed item IDs", async () => {
    const one = await received();
    const other = await received();
    for (const item of [other.items[0], crypto.randomUUID(), "nonsense", ""]) {
      expect(await markItem(one.them.id, one.id, item, "bought"), item).toBe("gone");
    }
    expect(await marksOf(one.them.id, one.id)).toEqual({});
    expect(await marksOf(other.them.id, other.id)).toEqual({});
  });

  it("lets only the recipient change anything, and hides the list from others", async () => {
    const { me, them, id, items } = await received();
    const stranger = await newUser();
    for (const user of [me, stranger]) {
      for (const list of [id, crypto.randomUUID(), "nonsense"]) {
        expect(await markItem(user.id, list, items[0], "bought")).toBe("gone");
        expect(await finishList(user.id, list, 100)).toBe("gone");
        expect(await reopenList(user.id, list)).toBe("gone");
      }
    }
    // Also once it is finished, so that nothing tells them it exists.
    await finishList(them.id, id, 3);
    expect(await markItem(stranger.id, id, items[0], "bought")).toBe("gone");
    expect(await finishList(stranger.id, id, 100)).toBe("gone");
    expect(await reopenList(stranger.id, id)).toBe("gone");
    expect(await reopenList(me.id, id)).toBe("gone");
    expect((await row(id))!.finishedAt).not.toBeNull();
    expect(await getShopping(stranger.id, id, "inbox")).toBeNull();
    expect(await getShopping(stranger.id, id, "sent")).toBeNull();
    expect(await getShopping(me.id, id, "inbox")).toBeNull();
    expect(await getShopping(them.id, id, "sent")).toBeNull();
    for (const bad of [crypto.randomUUID(), "nonsense"]) {
      expect(await getShopping(them.id, bad, "inbox")).toBeNull();
    }
  });

  it("keeps the last tap when an older one of the same page arrives late", async () => {
    const { them, id, items } = await received();
    const client = crypto.randomUUID();
    const tap = (seq: number, mark: "bought" | "unavailable" | null, by = client) =>
      markItem(them.id, id, items[0], mark, { client: by, seq });

    await tap(3, "unavailable");
    for (const seq of [1, 2, 3]) expect(await tap(seq, "bought")).toHaveProperty("version");
    expect(await marksOf(them.id, id)).toEqual({ [items[0]]: "unavailable" });

    await tap(5, null); // Unmarking counts like any tap.
    await tap(4, "bought");
    expect(await marksOf(them.id, id)).toEqual({});

    // Another page, or a reload, starts counting again.
    await tap(1, "bought", crypto.randomUUID());
    expect(await marksOf(them.id, id)).toEqual({ [items[0]]: "bought" });

    // Without JavaScript there is no order, and it does not block later taps.
    await markItem(them.id, id, items[0], "unavailable");
    await tap(1, null);
    expect(await marksOf(them.id, id)).toEqual({});
  });

  it("keeps every one of many taps at once", async () => {
    const names = Array.from({ length: 15 }, (_, i) => `Item ${i}`);
    const { them, id, items } = await received(names);
    const before = (await row(id))!.version;
    const client = crypto.randomUUID();
    await Promise.all(
      items.map((item, seq) => markItem(them.id, id, item, "bought", { client, seq })),
    );
    expect(Object.keys((await marksOf(them.id, id))!)).toHaveLength(15);
    expect((await row(id))!.version).toBe(before + 15);
  });
});

describe("finishing and reopening", () => {
  it("is refused if more are unmarked than agreed, changing nothing", async () => {
    const { them, id, items } = await received();
    await markItem(them.id, id, items[0], "bought");
    const before = await row(id);

    expect(await finishList(them.id, id, 1)).toBe("unmarked");
    expect(await finishList(them.id, id, 0)).toBe("unmarked");
    expect(await row(id)).toEqual(before);
    expect(await finishList(them.id, id, 2)).toBe("finished");
    expect((await row(id))!.finishedAt).not.toBeNull();
  });

  it("can be repeated, and reopening keeps the marks and allows more", async () => {
    const { me, them, id, items } = await received();
    await markItem(them.id, id, items[0], "unavailable");
    expect(await finishList(them.id, id, 2)).toBe("finished");
    const finished = await row(id);
    expect(await finishList(them.id, id, 2)).toBe("finished");
    expect(await row(id)).toEqual(finished);
    expect((await getShopping(me.id, id, "sent"))!.finished).toBe(true);

    expect(await reopenList(them.id, id)).toBe("reopened");
    const reopened = await row(id);
    expect(await reopenList(them.id, id)).toBe("reopened");
    expect(await row(id)).toEqual(reopened);
    expect(reopened!.version).toBe(finished!.version + 1);
    expect(await marksOf(them.id, id)).toEqual({ [items[0]]: "unavailable" });
    expect(await markItem(them.id, id, items[1], "bought")).toHaveProperty("version");
    expect((await getShopping(me.id, id, "sent"))!.finished).toBe(false);
  });

  it("keeps waiting lists first among the active ones, and finished ones with the past", async () => {
    const { me, others, listId } = await sending();
    const them = others[0];
    for (const name of ["a", "b", "c"]) {
      await getPrisma().groceryList.update({ where: { id: listId }, data: { name } });
      await send(me, listId, [them]);
    }
    const [, b, c] = await rowsBetween(me.id, them.id);
    await acceptList(them.id, b.id);
    await acceptList(them.id, c.id);
    await finishList(them.id, b.id, 1);
    // The waiting one is the oldest, and still comes first.
    expect((await listInbox(them.id, activeSent)).map((list) => [list.name, list.status, list.finished])).toEqual([
      ["a", "waiting", false],
      ["c", "accepted", false],
    ]);
    expect((await listInbox(them.id, pastSent)).map((list) => [list.name, list.finished])).toEqual([["b", true]]);
  });

  it("shows the sender progress, and on the sent list's own page what is unavailable", async () => {
    const { me, them, id, items } = await received();
    await markItem(them.id, id, items[0], "bought");
    await markItem(them.id, id, items[1], "unavailable");
    expect((await listSent(me.id))[0]).toMatchObject({ total: 3, done: 2, finished: false });
    expect((await listInbox(them.id))[0]).toMatchObject({ itemCount: 3, done: 2 });
    // The page of the list counts the unavailable ones from these.
    const marks = { [items[0]]: "bought", [items[1]]: "unavailable" };
    expect(await marksOf(me.id, id, "sent")).toEqual(marks);
    expect((await getSentList(me.id, id, "sent"))!.items.map((item) => item.mark)).toEqual(["bought", "unavailable", null]);
    await finishList(them.id, id, 1);
    expect((await listSent(me.id))[0]).toMatchObject({ finished: true });
  });

  it.each([1, 2, 3, 11, 100])("words the question about %i unmarked items in both languages", (n) => {
    for (const [locale, messages] of [["en", en], ["ar", ar]] as const) {
      const text = formatCount(locale, n, messages.shopping.finishQuestion);
      expect(text).not.toContain("#");
      expect(text.length).toBeGreaterThan(10);
    }
    expect(formatCount("en", n, en.shopping.finishQuestion)).toBe(
      n === 1 ? "1 item is not marked. Finish anyway?" : `${n} items are not marked. Finish anyway?`,
    );
  });
});

describe("what changes nothing", () => {
  it("leaves the version: a refused mark, finishing twice and reopening twice", async () => {
    const { them, id, items } = await received(["Milk"]);
    const version = async () => (await row(id))!.version;

    expect(await finishList(them.id, id, 1)).toBe("finished");
    const finished = await version();
    expect(await markItem(them.id, id, items[0], "bought")).toEqual({ finishedVersion: finished });
    expect(await version()).toBe(finished);
    expect(await finishList(them.id, id, 1)).toBe("finished");
    expect(await version()).toBe(finished);

    expect(await reopenList(them.id, id)).toBe("reopened");
    const reopened = await version();
    expect(await reopenList(them.id, id)).toBe("reopened");
    expect(await version()).toBe(reopened);
  });

  it.each(["removed", "foreign", "waiting", "declined"] as const)(
    "answers gone to every change of a %s list, and leaves it as it was",
    async (state) => {
      const { them, id, items } = await received(["Milk"], state === "removed" || state === "foreign");
      // Finished too, where it can be: that must not show through.
      if (state === "removed" || state === "foreign") await finishList(them.id, id, 1);
      if (state === "removed") expect(await removeReceived(them.id, id)).toBe("removed");
      if (state === "declined") await declineList(them.id, id);
      const user = state === "foreign" ? await newUser() : them;
      const before = await row(id);

      expect(await markItem(user.id, id, items[0], "bought")).toBe("gone");
      expect(await finishList(user.id, id, 100)).toBe("gone");
      expect(await reopenList(user.id, id)).toBe("gone");
      expect(await row(id)).toEqual(before);
    },
  );
});

/**
 * Starts `call` while another connection has changed the list and not yet
 * committed, and commits once `call` waits for it.
 */
async function during<T>(id: string, change: string, call: () => Promise<T>) {
  const client = new Client({ connectionString: requireTestDatabaseUrl() });
  await client.connect();
  try {
    await client.query("BEGIN");
    await client.query(`UPDATE "SentList" SET ${change}, version = version + 1 WHERE id = $1`, [id]);
    const [{ pid }] = (await client.query("SELECT pg_backend_pid() AS pid")).rows;
    const result = call();
    await vi.waitFor(async () => {
      const [{ count }] = await getPrisma().$queryRaw<{ count: bigint }[]>`
        SELECT count(*) FROM pg_stat_activity WHERE ${pid}::int = ANY(pg_blocking_pids(pid))`;
      expect(Number(count)).toBe(1);
    }, { timeout: 5_000 });
    await client.query("COMMIT");
    return await result;
  } finally {
    await client.end();
  }
}

describe("a change that waits for another one", () => {
  const FINISH = '"finishedAt" = now()';
  const REOPEN = '"finishedAt" = NULL';

  it("reopens a list that was finished meanwhile", async () => {
    const { them, id } = await received(["Milk"]);
    expect(await during(id, FINISH, () => reopenList(them.id, id))).toBe("reopened");
    expect((await row(id))!.finishedAt).toBeNull();
  });

  it("finishes a finished list that was reopened meanwhile", async () => {
    const { them, id } = await received(["Milk"]);
    await finishList(them.id, id, 1);
    expect(await during(id, REOPEN, () => finishList(them.id, id, 1))).toBe("finished");
    expect((await row(id))!.finishedAt).not.toBeNull();
  });

  it("marks a finished list that was reopened meanwhile", async () => {
    const { them, id, items } = await received(["Milk"]);
    await finishList(them.id, id, 1);
    const result = await during(id, REOPEN, () => markItem(them.id, id, items[0], "bought"));
    expect(result).toEqual({ version: (await row(id))!.version });
    expect(await marksOf(them.id, id)).toEqual({ [items[0]]: "bought" });
  });

  it("refuses a mark on a list that was finished meanwhile", async () => {
    const { them, id, items } = await received(["Milk"]);
    const result = await during(id, FINISH, () => markItem(them.id, id, items[0], "bought"));
    expect(result).toEqual({ finishedVersion: (await row(id))!.version });
    expect(await marksOf(them.id, id)).toEqual({});
  });

  it("finds a list gone that was removed meanwhile", async () => {
    const { them, id } = await received(["Milk"]);
    const removed = '"recipientRemovedAt" = now()';
    expect(await during(id, removed, () => reopenList(them.id, id))).toBe("gone");
  });
});

describe("after the sender loses the list", () => {
  const stopSeeing = async (me: TestUser, id: string) => {
    expect(await getShopping(me.id, id, "sent")).toBeNull();
    expect(await getSentList(me.id, id, "sent")).toBeNull();
    expect((await listSent(me.id)).map((list) => list.id)).not.toContain(id);
  };

  it.each([
    ["removed the contact", (me: TestUser, them: TestUser) => removeContact(me, them.id)],
    ["was removed", (me: TestUser, them: TestUser) => removeContact(them, me.id)],
    ["was blocked", (me: TestUser, them: TestUser) => blockContact(them, me.id)],
  ])("because they %s: later marks are theirs no more", async (_what, end) => {
    const { me, them, id, items } = await received();
    await markItem(them.id, id, items[0], "bought");
    const stamp = await viewStamp(me.id, "sent");
    await end(me, them);
    await stopSeeing(me, id);
    expect(await viewStamp(me.id, "sent")).not.toBe(stamp);

    // The recipient goes on shopping.
    expect(await markItem(them.id, id, items[1], "bought")).toHaveProperty("version");
    expect(await finishList(them.id, id, 1)).toBe("finished");
    await stopSeeing(me, id);
  });

  it("because they removed the entry", async () => {
    const { me, them, id, items } = await received();
    await removeSent(me.id, id);
    expect(await markItem(them.id, id, items[0], "bought")).toHaveProperty("version");
    await stopSeeing(me, id);
  });

  it("changes the stamp of both views on every mark, finish and reopening", async () => {
    const { me, them, id, items } = await received();
    const stamps = async () => [await viewStamp(them.id, "inbox"), await viewStamp(me.id, "sent")];
    let last = await stamps();
    for (const change of [
      () => markItem(them.id, id, items[0], "bought"),
      () => finishList(them.id, id, 2),
      () => reopenList(them.id, id),
      () => removeReceived(them.id, id),
    ]) {
      await change();
      const next = await stamps();
      expect(next[0]).not.toBe(last[0]);
      last = next;
    }
  });
});

describe("races", () => {
  it("between unmarking and finishing: never finishes with more unmarked than agreed", async () => {
    for (let i = 0; i < 10; i++) {
      const { them, id, items } = await received(["Milk", "Eggs"]);
      await markItem(them.id, id, items[0], "bought");
      const calls = [
        () => markItem(them.id, id, items[0], null),
        () => finishList(them.id, id, 1),
      ];
      if (i % 2) calls.reverse();
      const results = await Promise.all(calls.map((call) => call()));
      const [marked, finished] = i % 2 ? results.reverse() : results;
      const left = await getPrisma().sentItem.count({ where: { sentListId: id, mark: null } });
      if (finished === "finished") {
        expect(marked).toEqual({ finishedVersion: (await row(id))!.version });
        expect(left).toBe(1);
      } else {
        expect(finished).toBe("unmarked");
        expect(left).toBe(2);
        expect((await row(id))!.finishedAt).toBeNull();
      }
    }
  });

  it("between finishing and reopening ends in one of the two states", async () => {
    const { them, id } = await received(["Milk"]);
    for (let i = 0; i < 10; i++) {
      const [finished, reopened] = await Promise.all([
        finishList(them.id, id, 1),
        reopenList(them.id, id),
      ]);
      expect(finished).toBe("finished");
      expect(reopened).toBe("reopened");
      await reopenList(them.id, id);
      expect((await row(id))!.finishedAt).toBeNull();
    }
  });

  it("never calls a list gone that the recipient can shop", async () => {
    const { them, id, items } = await received(["Milk"]);
    const finish = () => finishList(them.id, id, 1);
    const reopen = () => reopenList(them.id, id);
    const mark = () => markItem(them.id, id, items[0], "bought");
    const both = async (i: number, a: () => Promise<unknown>, b: () => Promise<unknown>) => {
      const results = await Promise.all((i % 2 ? [b, a] : [a, b]).map((call) => call()));
      return i % 2 ? results.reverse() : results;
    };
    for (let i = 0; i < 20; i++) {
      await reopen();
      expect(await both(i, reopen, finish)).toEqual(["reopened", "finished"]);

      await finish();
      const [marked, reopened] = await both(i, mark, reopen);
      expect(reopened).toBe("reopened");
      expect(marked).not.toBe("gone");

      await finish();
      expect(await both(i, finish, reopen)).toEqual(["finished", "reopened"]);
    }
  });

  it("between marking and removing gives no error", async () => {
    for (let i = 0; i < 10; i++) {
      const { me, them, id, items } = await received(["Milk"]);
      if (i % 2) await removeSent(me.id, id);
      const [marked, removed] = await Promise.all([
        markItem(them.id, id, items[0], "bought"),
        removeReceived(them.id, id),
      ]);
      expect(removed).toBe("removed");
      if (marked !== "gone") expect(marked).toHaveProperty("version");
      expect(await getShopping(them.id, id, "inbox")).toBeNull();
      expect(await markItem(them.id, id, items[0], null)).toBe("gone");
      expect(await row(id) === null).toBe(Boolean(i % 2));
    }
  });

  it("between two devices: both are saved, the later arrival wins an item", async () => {
    const { them, id, items } = await received(["Milk", "Eggs"]);
    const [phone, tablet] = [crypto.randomUUID(), crypto.randomUUID()];
    await Promise.all([
      markItem(them.id, id, items[0], "bought", { client: phone, seq: 7 }),
      markItem(them.id, id, items[1], "unavailable", { client: tablet, seq: 1 }),
    ]);
    expect(await marksOf(them.id, id)).toEqual({ [items[0]]: "bought", [items[1]]: "unavailable" });
    await markItem(them.id, id, items[0], "unavailable", { client: tablet, seq: 2 });
    expect((await marksOf(them.id, id))![items[0]]).toBe("unavailable");
  });
});

describe("/api/shopping", () => {
  it("marks, and answers the list and the view", async () => {
    const { me, them, id, items } = await received();
    await signedIn(them);
    const marked = await post(body(id, items[0]));
    expect(marked).toEqual({ status: 200, body: { result: { version: (await row(id))!.version } } });
    const list = {
      status: "accepted",
      finished: false,
      version: (await row(id))!.version,
      marks: { [items[0]]: "bought" },
    };
    expect(await get(`view=inbox&id=${id}`)).toEqual({ status: 200, body: { list } });
    expect((await get("view=inbox")).body).toEqual({ stamp: await viewStamp(them.id, "inbox") });
    await signedIn(me);
    expect(await get(`view=sent&id=${id}`)).toEqual({ status: 200, body: { list } });
    expect((await get("view=sent")).body).toEqual({ stamp: await viewStamp(me.id, "sent") });
  });

  it("answers foreign, unknown and malformed IDs identically", async () => {
    const { me, them, id, items } = await received();
    const stranger = await newUser();
    const other = await received();
    for (const user of [stranger, me]) {
      await signedIn(user);
      for (const list of [id, crypto.randomUUID(), "nonsense", ""]) {
        expect(await post(body(list, items[0]))).toEqual({ status: 200, body: { result: "gone" } });
        expect(await get(`view=inbox&id=${list}`)).toEqual({ status: 200, body: { list: null } });
      }
    }
    await signedIn(stranger);
    expect(await get(`view=sent&id=${id}`)).toEqual({ status: 200, body: { list: null } });
    await signedIn(them);
    for (const item of [other.items[0], crypto.randomUUID(), "nonsense"]) {
      expect(await post(body(id, item))).toEqual({ status: 200, body: { result: "gone" } });
    }
    expect(await marksOf(them.id, id)).toEqual({});
  });

  it("refuses a request without a session, or from someone without a name", async () => {
    const { them, id, items } = await received();
    const nameless = await newUser();
    await getPrisma().user.update({ where: { id: nameless.id }, data: { name: null } });
    for (const user of [null, nameless]) {
      request = fakeRequest();
      if (user) await signedIn(user);
      expect(await post(body(id, items[0]))).toEqual({ status: 401, body: {} });
      expect(await get(`view=inbox&id=${id}`)).toEqual({ status: 401, body: {} });
      expect(await get("view=sent")).toEqual({ status: 401, body: {} });
    }
    expect(await marksOf(them.id, id)).toEqual({});
  });

  it.each([null, "text/plain", "application/x-www-form-urlencoded", "multipart/form-data"])(
    "refuses a POST with content type %s",
    async (type) => {
      const { them, id, items } = await received();
      await signedIn(them);
      expect(await post(body(id, items[0]), type)).toEqual({ status: 415, body: {} });
      expect(await marksOf(them.id, id)).toEqual({});
    },
  );

  it("refuses a body it cannot use", async () => {
    const { them, id, items } = await received();
    await signedIn(them);
    for (const bad of [
      "{",
      "null",
      "[]",
      body(1, items[0]),
      body(id, null),
      body(id, items[0], { mark: "" }),
      body(id, items[0], { mark: "lost" }),
      body(id, items[0], { mark: undefined }),
      body(id, items[0], { client: "nonsense" }),
      body(id, items[0], { client: undefined }),
      body(id, items[0], { seq: -1 }),
      body(id, items[0], { seq: 1.5 }),
      body(id, items[0], { seq: "1" }),
      body(id, items[0], { seq: 2_000_000_001 }),
    ]) {
      expect(await post(bad), JSON.stringify(bad)).toEqual({ status: 400, body: {} });
    }
    expect(await marksOf(them.id, id)).toEqual({});
  });

  describe("a body over 2 KB", () => {
    // Valid JSON for a real item, so that only its size can stop the mark.
    const tooLong = (listId: string, itemId: string) =>
      JSON.stringify(body(listId, itemId, { padding: "x".repeat(2048) }));

    /** A request that hands out its body only when read, and tells what was asked. */
    const lazy = (text: string, length: boolean) => {
      const bytes = new TextEncoder().encode(text);
      const seen = { pulls: 0 };
      let at = 0;
      const stream = new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            seen.pulls += 1;
            if (at >= bytes.length) return controller.close();
            controller.enqueue(bytes.slice(at, (at += 512)));
          },
        },
        { highWaterMark: 0 },
      );
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (length) headers["content-length"] = String(bytes.length);
      const request = new NextRequest(url, { method: "POST", headers, body: stream, duplex: "half" });
      return { request, seen };
    };

    it.each([
      ["with", true],
      ["without", false],
    ])("%s Content-Length is 413 when signed in, and marks nothing", async (_, length) => {
      const { them, id, items } = await received(["Milk"]);
      await signedIn(them);
      const { request: sent } = lazy(tooLong(id, items[0]), length);
      expect(sent.headers.has("content-length")).toBe(length);
      const response = await POST(sent);
      expect(response.status).toBe(413);
      expect(await response.json()).toEqual({});
      expect(await marksOf(them.id, id)).toEqual({});
    });

    it.each([
      ["with", true],
      ["without", false],
    ])("%s Content-Length is 401 when signed out, and is not read", async (_, length) => {
      const { them, id, items } = await received(["Milk"]);
      request = fakeRequest();
      const { request: sent, seen } = lazy(tooLong(id, items[0]), length);
      const response = await POST(sent);
      expect(response.status).toBe(401);
      expect(seen.pulls).toBe(0);
      expect(sent.bodyUsed).toBe(false);
      expect(await marksOf(them.id, id)).toEqual({});
    });
  });

  it("answers 503 when the database fails", async () => {
    const { them, id, items } = await received();
    await signedIn(them);
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(getPrisma(), "$transaction").mockRejectedValueOnce(new Error("down"));
    expect(await post(body(id, items[0]))).toEqual({ status: 503, body: {} });
  });
});

describe("the form action", () => {
  it("marks, finishes and reopens", async () => {
    const { them, id, items } = await received();
    await signedIn(them);
    expect(await press("mark", id, { itemId: items[0], mark: "bought" })).toBe("");
    expect(await press("finish", id, { unmarked: "1" })).toBe("unmarked");
    expect(await press("finish", id, { unmarked: "nonsense" })).toBe("unmarked");
    expect(await press("finish", id, { unmarked: "2" })).toBe("finished");
    expect(await press("mark", id, { itemId: items[1], mark: "bought" })).toBe("refused");
    expect(await press("reopen", id)).toBe("reopened");
    expect(await press("mark", id, { itemId: items[0], mark: "" })).toBe("");
    expect(await marksOf(them.id, id)).toEqual({});
  });

  it("refuses unknown intents and marks", async () => {
    const { them, id, items } = await received();
    await signedIn(them);
    expect(await press("mark", id, { itemId: items[0], mark: "lost" })).toBe("unavailable");
    expect(await press("delete", id)).toBe("unavailable");
    expect(await marksOf(them.id, id)).toEqual({});
  });

  it("answers foreign, unknown and malformed IDs identically, and needs a session", async () => {
    const { me, them, id, items } = await received();
    const stranger = await newUser();
    for (const user of [stranger, me]) {
      await signedIn(user);
      for (const list of [id, crypto.randomUUID(), "nonsense"]) {
        for (const intent of ["mark", "finish", "reopen"]) {
          expect(await press(intent, list, { itemId: items[0], mark: "bought" })).toBe("/?note=gone");
        }
      }
    }
    request = fakeRequest();
    for (const intent of ["mark", "finish", "reopen"]) {
      expect(await press(intent, id, { itemId: items[0], mark: "bought" })).toMatch(/^\/sign-in/);
    }
    expect(await marksOf(them.id, id)).toEqual({});
  });
});
