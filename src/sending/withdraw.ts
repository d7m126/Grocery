import type { Prisma } from "@/generated/prisma/client";

/**
 * Deals with the household invitations and lists between two people who are no
 * longer contacts: waiting invitations and lists are withdrawn, and accepted
 * lists stay with the recipient only. Declined ones stay as they are, with both.
 * Call it in the transaction that ends the contact.
 */
export async function withdrawBetween(tx: Prisma.TransactionClient, one: string, other: string) {
  const between = {
    OR: [
      { senderId: one, recipientId: other },
      { senderId: other, recipientId: one },
    ],
  };
  await tx.householdInvite.deleteMany({ where: between });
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
