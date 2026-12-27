import { getPrisma } from "@/lib/prisma";

import { randomPhone } from "./auth-helpers";

export const newUser = (name = "Test User", phone = randomPhone()) =>
  getPrisma()
    .user.create({ data: { name, phone } })
    .then((user) => ({ id: user.id, phone, name }));

export type TestUser = Awaited<ReturnType<typeof newUser>>;

/** A Google account: an email and no phone number. */
export const newGoogleUser = (name = "Google User", email = `g-${crypto.randomUUID()}@example.com`) =>
  getPrisma()
    .user.create({ data: { name, email, googleId: `google-${crypto.randomUUID()}` } })
    .then((user) => ({ id: user.id, phone: null, email, name }));

/** Contacts written straight to the database, to get near the limit quickly. */
export async function fillContacts(userId: string, count: number) {
  const others = Array.from({ length: count }, () => ({
    id: crypto.randomUUID(),
    // Outside the Saudi range that the other tests draw from.
    phone: `+000${crypto.randomUUID()}`,
    name: "Filler",
  }));
  await getPrisma().user.createMany({ data: others });
  await getPrisma().contact.createMany({
    data: others.map(({ id }) => {
      const [userAId, userBId] = [userId, id].sort();
      return { userAId, userBId };
    }),
  });
}

export const contactRows = (one: string, other: string) =>
  getPrisma().contact.count({
    where: {
      OR: [
        { userAId: one, userBId: other },
        { userAId: other, userBId: one },
      ],
    },
  });
