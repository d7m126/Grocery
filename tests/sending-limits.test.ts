import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

import { blockContact, removeContact } from "@/contacts/contacts";
import { getPrisma } from "@/lib/prisma";
import { updateItem } from "@/lists/lists";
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
import { itemsOf, thing } from "./lists-helpers";
import {
  befriend,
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

afterEach(() => void vi.useRealTimers());
afterAll(resetSharedClient);

const freeze = (at = new Date()) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(at);
  return at.getTime();
};
const sendTimes = async (count: number, ...args: Parameters<typeof send>) => {
  for (let i = 0; i < count; i++) expect(await send(...args)).toBe("sent");
};

describe("waiting lists per person", () => {
  it("stops at 10, and answering or cancelling makes room", async () => {
    const { me, others, listId } = await sending();
    const them = others[0];
    await sendTimes(10, me, listId, others);
    expect(await send(me, listId, others)).toEqual({ waitingLimit: them.id });
    expect(await logged(me.id)).toBe(10);

    const rows = await rowsBetween(me.id, them.id);
    for (const [index, free] of [acceptList, declineList].entries()) {
      await free(them.id, rows[index].id);
      await sendTimes(1, me, listId, others);
      expect(await send(me, listId, others)).toEqual({ waitingLimit: them.id });
    }
    await cancelList(me.id, rows[2].id);
    await sendTimes(1, me, listId, others);

    // The other direction has its own count.
    expect(await send(them, await listWith(them), [me])).toBe("sent");
  });

  it("sends to nobody when one recipient is full", async () => {
    const { me, others, listId } = await sending(3);
    await sendTimes(10, me, listId, [others[1]]);
    expect(await send(me, listId, others)).toEqual({ waitingLimit: others[1].id });
    expect(await sentBy(me.id)).toBe(10);
    expect(await logged(me.id)).toBe(10);
  });

  it("holds under parallel sends", async () => {
    const { me, others, listId } = await sending();
    await sendTimes(7, me, listId, others);
    const results = await Promise.all(Array.from({ length: 10 }, () => send(me, listId, others)));
    expect(results.filter((r) => r === "sent")).toHaveLength(3);
    expect(results.filter((r) => typeof r === "object")).toHaveLength(7);
    expect(await sentBy(me.id)).toBe(10);
  });
});

describe("50 copies in 24 hours", () => {
  it("counts each recipient, all or none, even after cancelling", async () => {
    freeze();
    const { me, others, listId } = await sending(2);
    await fillLog(me.id, 49);
    expect(await send(me, listId, others)).toBe("dailyLimit");
    expect(await sentBy(me.id)).toBe(0);
    expect(await logged(me.id)).toBe(49);
    expect(await send(me, listId, [others[0]])).toBe("sent");
    const [{ id }] = await rowsBetween(me.id, others[0].id);
    expect(await cancelList(me.id, id)).toBe("cancelled");
    expect(await send(me, listId, [others[1]])).toBe("dailyLimit");
  });

  it("answers a repeat of the 50th form as sent", async () => {
    freeze();
    const { me, others, listId } = await sending();
    await fillLog(me.id, 49);
    const key = crypto.randomUUID();
    expect(await send(me, listId, others, key)).toBe("sent");
    expect(await send(me, listId, others, key)).toBe("sent");
    expect(await sentBy(me.id)).toBe(1);
  });

  it("is a rolling window", async () => {
    const now = freeze();
    const { me, others, listId } = await sending();
    await fillLog(me.id, 50, new Date(now - 24 * 3_600_000 + 1));
    expect(await send(me, listId, others)).toBe("dailyLimit");
    vi.setSystemTime(now + 1);
    expect(await send(me, listId, others)).toBe("sent");
    expect(await logged(me.id)).toBe(1);
  });

  it("holds under parallel sends to different people", async () => {
    freeze();
    const { me, others, listId } = await sending(8);
    await fillLog(me.id, 45);
    const results = await Promise.all(others.map((other) => send(me, listId, [other])));
    expect(results.filter((r) => r === "sent")).toHaveLength(5);
    expect(results.filter((r) => r === "dailyLimit")).toHaveLength(3);
    expect(await sentBy(me.id)).toBe(5);
    expect(await logged(me.id)).toBe(50);
  });

  it("refuses more than 50 recipients at once", async () => {
    const { me, listId } = await sending();
    const ids = Array.from({ length: 51 }, () => crypto.randomUUID());
    expect(await sendList(me, listId, ids, crypto.randomUUID())).toBe("dailyLimit");
  });
});

// Each race runs several times, since either side may win.
const ROUNDS = 12;

describe("races", () => {
  it.each([
    ["accept", acceptList, "accepted"],
    ["decline", declineList, "declined"],
  ] as const)("%s against cancel: one wins", async (_name, answer, status) => {
    for (let i = 0; i < ROUNDS; i++) {
      const { me, them, id } = await oneSent();
      const calls = [() => answer(them.id, id), () => cancelList(me.id, id)];
      if (i % 2) calls.reverse();
      const results = await Promise.all(calls.map((call) => call()));
      const left = await row(id);
      if (left) {
        expect(left.status).toBe(status);
        expect(results).toEqual(expect.arrayContaining([status, "answered"]));
      } else {
        expect(results).toEqual(expect.arrayContaining(["gone", "cancelled"]));
      }
    }
  });

  it("accept against decline: one wins", async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const { them, id } = await oneSent();
      const [accepted, declined] = await Promise.all([acceptList(them.id, id), declineList(them.id, id)]);
      expect([accepted, declined]).toEqual(
        (await row(id))!.status === "accepted" ? ["accepted", "answered"] : ["answered", "declined"],
      );
    }
  });

  it.each(["remove", "block"])("accept against %s: the sender never keeps it", async (how) => {
    for (let i = 0; i < ROUNDS; i++) {
      const { me, them, id } = await oneSent();
      const end = how === "remove" ? removeContact : blockContact;
      const [accepted] = await Promise.all([acceptList(them.id, id), end(i % 2 ? me : them, (i % 2 ? them : me).id)]);
      expect(await listSent(me.id)).toEqual([]);
      const left = await row(id);
      if (left) {
        expect(left.status).toBe("accepted");
        expect(await listInbox(them.id)).toHaveLength(1);
      } else {
        expect(accepted).toBe("gone");
      }
    }
  });

  it.each(["remove by sender", "remove by recipient", "block by sender", "block by recipient"])(
    "send against %s: nothing is left waiting",
    async (how) => {
      for (let i = 0; i < ROUNDS; i++) {
        const { me, others, listId } = await sending();
        const them = others[0];
        const end = how.startsWith("remove") ? removeContact : blockContact;
        const [actor, other] = how.endsWith("sender") ? [me, them] : [them, me];
        const [result] = await Promise.all([send(me, listId, others), end(actor, other.id)]);
        expect(["sent", "notContact"]).toContain(result);
        expect(await sentBy(me.id)).toBe(0);
      }
    },
  );

  it("removing on both sides at once leaves no row", async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const { me, them, id } = await oneSent();
      await acceptList(them.id, id);
      expect(await Promise.all([removeSent(me.id, id), removeReceived(them.id, id)])).toEqual(["removed", "removed"]);
      expect(await row(id)).toBeNull();
    }
  });

  it("removing a received list while the contact ends leaves no row", async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const { me, them, id } = await oneSent();
      await acceptList(them.id, id);
      await Promise.all([removeContact(me, them.id), removeReceived(them.id, id)]);
      expect(await row(id)).toBeNull();
    }
  });

  it("copies one state of a list that is being edited", async () => {
    const me = await newUser();
    const them = await newUser();
    await befriend(me, them);
    const listId = await listWith(me, ["0", "0"]);
    const [first, second] = await itemsOf(me.id, listId);
    const edit = async () => {
      for (let version = 1; version <= 15; version++) {
        for (const item of [first, second]) await updateItem(me.id, listId, item.id, thing(String(version)));
      }
    };
    await Promise.all([edit(), ...Array.from({ length: 8 }, () => send(me, listId, [them]))]);
    for (const { id } of await rowsBetween(me.id, them.id)) {
      const [a, b] = (await getSentList(them.id, id, "inbox"))!.items.map((item) => Number(item.name));
      expect([0, 1]).toContain(a - b);
    }
    expect(await getPrisma().sentList.count({ where: { senderId: me.id } })).toBe(8);
  });
});
