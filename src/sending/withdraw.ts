import type { Prisma } from "@/generated/prisma/client";

/**
 * Deals with the lists between two people who are no longer contacts: waiting
 * ones are withdrawn, and accepted ones stay with the recipient only. Declined
 * ones stay with the sender. Call it in the transaction that ends the contact.
 */
export async function withdrawBetween(tx: Prisma.TransactionClient, one: string, other: string) {
  const between = {
    OR: [
      { senderId: one, recipientId: other },
      { senderId: other, recipientId: one },
    ],
  };
  // Waiting first: one that is accepted meanwhile is then found as accepted.
  await tx.sentList.deleteMany({ where: { ...between, status: "waiting" } });
  await tx.sentList.updateMany({
    where: { ...between, status: "accepted", recipientRemovedAt: null, senderRemovedAt: null },
    data: { senderRemovedAt: new Date() },
  });
  await tx.sentList.deleteMany({
    where: { ...between, status: "accepted", recipientRemovedAt: { not: null } },
  });
}
