// What the badges on the tabs count: everything that still waits for the user's
// answer. It goes away by answering, not by looking, so nothing has to be
// recorded as seen and every device shows the same.
import { getPrisma } from "@/lib/prisma";
import { inInbox } from "@/sending/sent";

import type { Counts } from "./header";

export async function waitingCounts(user: { id: string; phone: string }): Promise<Counts> {
  const [inbox, household, profile] = await Promise.all([
    getPrisma().sentList.count({ where: { ...inInbox(user.id), status: "waiting" } }),
    getPrisma().householdInvite.count({ where: { recipientId: user.id } }),
    getPrisma().contactRequest.count({ where: { phone: user.phone, hiddenAt: null } }),
  ]);
  return { inbox, household, profile };
}
