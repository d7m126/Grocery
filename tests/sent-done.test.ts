import { afterAll, describe, expect, it } from "vitest";

import { declineList, newestSentTo, removeSent } from "@/sending/sent";

import { newUser } from "./contacts-helpers";
import { befriend, rowsBetween, send, sending } from "./sending-helpers";
import { resetSharedClient } from "./test-database";

afterAll(resetSharedClient);

// "Follow the list" on the page after sending leads to this one.
describe("the newest list sent to a person", () => {
  it("is the latest one from this sender to this person, and nobody else's", async () => {
    const { me, others, listId } = await sending(2);
    const [them, other] = others;
    expect(await newestSentTo(me.id, them.id)).toBeUndefined();

    await send(me, listId, [them]);
    await send(me, listId, [them]);
    await send(me, listId, [other]);
    const [first, second] = await rowsBetween(me.id, them.id);
    expect(await newestSentTo(me.id, them.id)).toBe(second.id);
    expect(second.id).not.toBe(first.id);

    // One that the sender removed from their view is not followed.
    // Only one that is no longer waiting can be removed.
    await declineList(them.id, second.id);
    await removeSent(me.id, second.id);
    expect(await newestSentTo(me.id, them.id)).toBe(first.id);
    await declineList(them.id, first.id);
    await removeSent(me.id, first.id);
    expect(await newestSentTo(me.id, them.id)).toBeUndefined();
    await send(me, listId, [them]);

    // Not for someone else, and not the other way round.
    const stranger = await newUser();
    await befriend(stranger, them);
    expect(await newestSentTo(stranger.id, them.id)).toBeUndefined();
    expect(await newestSentTo(them.id, me.id)).toBeUndefined();
  });
});
