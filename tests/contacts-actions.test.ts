import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { startSession } from "@/auth/session";
import { contactsAction } from "@/contacts/actions";
import { contactsOverview } from "@/contacts/contacts";
import type { ContactsState } from "@/contacts/state";
import { getPrisma } from "@/lib/prisma";

import { fakeRequest, randomPhone } from "./auth-helpers";
import { newUser, type TestUser } from "./contacts-helpers";
import { resetSharedClient } from "./test-database";

let request = fakeRequest();
vi.mock("next/headers", () => ({
  cookies: async () => request.cookies,
  headers: async () => request.headers,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

beforeEach(() => {
  request = fakeRequest();
});
afterAll(resetSharedClient);

async function act(me: TestUser, fields: Record<string, string>): Promise<ContactsState> {
  request = fakeRequest();
  await startSession(me.id);
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return contactsAction({ id: 0, country: "SA", phone: "" }, form);
}
const add = (me: TestUser, phone: string, country = "SA") =>
  act(me, { intent: "add", phone, country });
const local = (phone: string) => `0${phone.slice(4)}`;

describe("contacts action", () => {
  it("accepts numbers the way sign-in does", async () => {
    const me = await newUser();
    const phones = [randomPhone(), randomPhone(), randomPhone()];
    const arabic = local(phones[1]).replace(/\d/g, (d) => "٠١٢٣٤٥٦٧٨٩"[Number(d)]);

    for (const input of [local(phones[0]), arabic, `\u200e${phones[2]}`]) {
      expect(await add(me, input)).toMatchObject({ done: "sent", phone: "" });
    }

    expect((await contactsOverview(me)).outgoing.map((r) => r.phone).sort()).toEqual(phones.sort());
  });

  it("keeps the typed input on an invalid number", async () => {
    const me = await newUser();
    for (const input of ["", "0112345678", "hello", "05012345"]) {
      expect(await add(me, input)).toMatchObject({ error: "invalidPhone", phone: input, adding: true });
    }
    expect((await contactsOverview(me)).outgoing).toEqual([]);
  });

  it("answers the same whatever is behind the number", async () => {
    const phones = {
      noAccount: randomPhone(),
      account: (await newUser("Secret Name")).phone,
      blockedMe: "",
      declinedMe: "",
    };
    const me = await newUser();
    const blocker = await newUser("Secret Blocker");
    await getPrisma().block.create({ data: { blockerId: blocker.id, blockedId: me.id } });
    phones.blockedMe = blocker.phone;
    const decliner = await newUser("Secret Decliner");
    phones.declinedMe = decliner.phone;

    const answers = [];
    const again = [];
    for (const [kind, phone] of Object.entries(phones)) {
      const first = await add(me, phone);
      answers.push({ ...first, id: 0 });
      if (kind === "declinedMe") {
        const [row] = (await contactsOverview(decliner)).incoming;
        await act(decliner, { intent: "decline", id: row.id });
      }
      const second = await add(me, phone);
      expect(second.phone).toBe(phone);
      again.push({ ...second, id: 0, phone: "" });
    }

    for (const answer of answers) expect(answer).toEqual(answers[0]);
    expect(answers[0]).toMatchObject({ done: "sent" });
    for (const answer of again) expect(answer).toEqual(again[0]);
    expect(again[0]).toMatchObject({ error: "alreadySent" });
    const mine = await contactsOverview(me);
    expect(mine.outgoing.map((r) => Object.keys(r).sort())).toEqual(Array(4).fill(["id", "phone"]));
    expect(JSON.stringify(mine)).not.toContain("Secret");
  });

  it("reports other people's request IDs and unknown intents as not found", async () => {
    const [a, b, stranger] = [await newUser(), await newUser(), await newUser()];
    await add(a, b.phone);
    const [{ id }] = (await contactsOverview(b)).incoming;

    for (const intent of ["accept", "decline", "cancel", "blockSender", "remove", "blockContact", "nope", "__proto__", "toString"]) {
      expect(await act(stranger, { intent, id }), intent).toMatchObject({ error: "notFound" });
    }
    expect((await contactsOverview(b)).incoming).toHaveLength(1);
  });

  it("sends signed-out and nameless users away without changing anything", async () => {
    const form = new FormData();
    form.set("intent", "add");
    form.set("phone", randomPhone());
    await expect(contactsAction({ id: 0, country: "SA", phone: "" }, form)).rejects.toMatchObject({
      digest: expect.stringContaining(";/sign-in?next=%2Fcontacts;"),
    });

    const nameless = await getPrisma().user.create({ data: { phone: randomPhone() } });
    await startSession(nameless.id);
    await expect(contactsAction({ id: 0, country: "SA", phone: "" }, form)).rejects.toMatchObject({
      digest: expect.stringContaining(";/welcome?next=%2Fcontacts;"),
    });
    expect(await getPrisma().contactRequest.count({ where: { senderId: nameless.id } })).toBe(0);
  });
});
