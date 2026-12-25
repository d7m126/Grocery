import { getPrisma } from "@/lib/prisma";
import { addItem } from "@/lists/lists";
import { sendList } from "@/sending/sent";

import { newUser, type TestUser } from "./contacts-helpers";
import { newList, thing } from "./lists-helpers";

export const befriend = (one: TestUser, other: TestUser) => {
  const [userAId, userBId] = [one.id, other.id].sort();
  return getPrisma().contact.create({ data: { userAId, userBId } });
};

/** A list with these items, added in this order. */
export async function listWith(owner: TestUser, names = ["Milk"], name = "Weekly") {
  const id = await newList(owner.id, name);
  for (const item of names) await addItem(owner.id, id, crypto.randomUUID(), thing(item));
  return id;
}

/** A sender with a list, and contacts to send it to. */
export async function sending(recipients = 1) {
  const me = await newUser("Sender");
  const others: TestUser[] = [];
  for (let i = 0; i < recipients; i++) {
    const other = await newUser(`Recipient ${i + 1}`);
    await befriend(me, other);
    others.push(other);
  }
  return { me, others, listId: await listWith(me) };
}

export const send = (me: TestUser, listId: string, to: TestUser[], key: string = crypto.randomUUID()) =>
  sendList(me, listId, to.map((user) => user.id), key);

export const rowsBetween = (senderId: string, recipientId: string) =>
  getPrisma().sentList.findMany({ where: { senderId, recipientId }, orderBy: { createdAt: "asc" } });

export const sentBy = (senderId: string) => getPrisma().sentList.count({ where: { senderId } });

export const logged = (senderId: string) => getPrisma().sendLog.count({ where: { senderId } });

/** One list sent from a new sender to a new contact, and its ID. */
export async function oneSent() {
  const { me, others, listId } = await sending();
  const them = others[0];
  const result = await send(me, listId, [them]);
  if (result !== "sent") throw new Error(JSON.stringify(result));
  const [{ id }] = await rowsBetween(me.id, them.id);
  return { me, them, listId, id };
}

export const row = (id: string) => getPrisma().sentList.findUnique({ where: { id } });

/** Send records written straight to the database, to get near the daily limit. */
export const fillLog = (senderId: string, count: number, createdAt = new Date()) =>
  getPrisma().sendLog.createMany({
    data: Array.from({ length: count }, () => ({ id: crypto.randomUUID(), senderId, createdAt })),
  });
