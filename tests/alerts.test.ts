import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { waitingCounts } from "@/alerts/counts";
import { COUNTS_HEADER, noCounts, readCounts, writeCounts } from "@/alerts/header";
import { GET as badges } from "@/app/api/badges/route";
import { GET as householdGet, POST as householdPost } from "@/app/api/household/route";
import { GET as shoppingGet, POST as shoppingPost } from "@/app/api/shopping/route";
import { POST as signOut } from "@/app/api/sign-out/route";
import { GET as manifest } from "@/app/manifest/route";
import { startSession } from "@/auth/session";
import { claimed, type Owned } from "@/components/unsaved";
import { locales } from "@/i18n/locales";
import { messages } from "@/i18n/messages";
import { getPrisma } from "@/lib/prisma";
import { formatCount } from "@/lists/format";
import { addItem } from "@/lists/lists";
import { acceptList, declineList, removeReceived } from "@/sending/sent";

import { fakeRequest } from "./auth-helpers";
import { newUser, type TestUser } from "./contacts-helpers";
import { home, invited, sharedList } from "./household-helpers";
import { thing } from "./lists-helpers";
import { oneSent } from "./sending-helpers";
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
afterEach(() => void vi.restoreAllMocks());
afterAll(resetSharedClient);

async function signedIn(user: TestUser) {
  request = fakeRequest();
  await startSession(user.id);
}

const sessions = (user: TestUser) => getPrisma().session.count({ where: { userId: user.id } });
const ask = (path: string, headers: Record<string, string> = {}) =>
  new NextRequest(`http://localhost${path}`, { headers });
const requestFrom = async (phone: string, hiddenAt: Date | null = null) => {
  const sender = await newUser("Asker");
  await getPrisma().contactRequest.create({ data: { senderId: sender.id, phone, hiddenAt } });
};

describe("waitingCounts", () => {
  it("is zero for someone with nothing", async () => {
    expect(await waitingCounts(await newUser())).toEqual(noCounts);
  });

  it("counts received lists only while they wait and are in the inbox", async () => {
    for (const answer of [acceptList, declineList]) {
      const { them, me, id } = await oneSent();
      expect(await waitingCounts(them)).toEqual({ ...noCounts, inbox: 1 });
      // The sender has nothing to answer.
      expect(await waitingCounts(me)).toEqual(noCounts);
      await answer(them.id, id);
      expect(await waitingCounts(them)).toEqual(noCounts);
    }
    const { them, id } = await oneSent();
    await acceptList(them.id, id);
    expect(await removeReceived(them.id, id)).toBe("removed");
    expect(await waitingCounts(them)).toEqual(noCounts);
  });

  it("counts invitations and contact requests for this user, and no hidden ones", async () => {
    const { owner, householdId } = await home(0);
    const { guest } = await invited(owner, householdId);
    await requestFrom(guest.phone);
    await requestFrom(guest.phone);
    await requestFrom(guest.phone, new Date());
    expect(await waitingCounts(guest)).toEqual({ inbox: 0, household: 1, profile: 2 });
    expect(await waitingCounts(owner)).toEqual(noCounts);
  });
});

describe("the counts header", () => {
  it("survives the trip", () => {
    const counts = { inbox: 12, household: 0, profile: 3 };
    expect(readCounts(writeCounts(counts))).toEqual(counts);
  });

  it("is nothing when missing", () => {
    expect(readCounts(null)).toBeNull();
    expect(readCounts("")).toBeNull();
  });
});

describe("GET /api/badges", () => {
  it("refuses whoever is not signed in, or has no name yet", async () => {
    const nameless = await getPrisma().user.create({ data: { phone: "+000-nameless-badges" } });
    for (const signIn of [async () => {}, () => startSession(nameless.id)]) {
      request = fakeRequest();
      await signIn();
      const response = await badges();
      expect(response.status).toBe(401);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toEqual({});
    }
  });

  it("answers the user's own counts, uncached", async () => {
    const { them } = await oneSent();
    await requestFrom((await newUser()).phone);
    await signedIn(them);
    const response = await badges();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ inbox: 1, household: 0, profile: 0 });
  });

  it("answers 503 without detail when the database fails", async () => {
    await signedIn(await newUser());
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(getPrisma().householdInvite, "count").mockRejectedValue(new Error("secret detail"));
    const response = await badges();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({});
  });
});

describe.each([
  ["/api/shopping?view=inbox", shoppingGet],
  ["/api/household", householdGet],
])("the counts along with GET %s", (path, GET) => {
  it("come only when asked for", async () => {
    const { them } = await oneSent();
    await signedIn(them);
    const plain = await GET(ask(path));
    expect(plain.status).toBe(200);
    expect(plain.headers.get(COUNTS_HEADER)).toBeNull();
    const asked = await GET(ask(path, { [COUNTS_HEADER]: "1" }));
    expect(asked.status).toBe(200);
    expect(asked.headers.get(COUNTS_HEADER)).toBe("1,0,0");
    expect(await asked.json()).toEqual(await plain.json());
  });

  it("do not come to someone signed out", async () => {
    const response = await GET(ask(path, { [COUNTS_HEADER]: "1" }));
    expect(response.status).toBe(401);
    expect(response.headers.get(COUNTS_HEADER)).toBeNull();
  });

  it("are left out, not fatal, when counting fails", async () => {
    await signedIn(await newUser());
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(getPrisma().contactRequest, "count").mockRejectedValue(new Error("x"));
    const response = await GET(ask(path, { [COUNTS_HEADER]: "1" }));
    expect(response.status).toBe(200);
    expect(response.headers.get(COUNTS_HEADER)).toBeNull();
  });
});

const signOutRequest = (type?: string) =>
  new NextRequest("http://localhost/api/sign-out", {
    method: "POST",
    headers: type ? { "content-type": type } : {},
    body: "{}",
  });

describe("POST /api/sign-out", () => {
  it.each([undefined, "text/plain", "application/x-www-form-urlencoded"])(
    "refuses the type %s and keeps the session",
    async (type) => {
      const user = await newUser();
      await signedIn(user);
      const response = await signOut(signOutRequest(type));
      expect(response.status).toBe(415);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await sessions(user)).toBe(1);
      expect(request.jar.has("session")).toBe(true);
    },
  );

  it("ends the session in the database and drops the cookie", async () => {
    const user = await newUser();
    await signedIn(user);
    const response = await signOut(signOutRequest("application/json"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await sessions(user)).toBe(0);
    expect(request.jar.has("session")).toBe(false);
  });

  it("is fine for someone signed out", async () => {
    expect((await signOut(signOutRequest("application/json"))).status).toBe(200);
  });

  it("answers 503 and keeps the cookie when the database fails", async () => {
    await signedIn(await newUser());
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(getPrisma().session, "deleteMany").mockRejectedValue(new Error("x"));
    const response = await signOut(signOutRequest("application/json"));
    expect(response.status).toBe(503);
    expect(request.jar.has("session")).toBe(true);
  });
});

describe("a mark tapped by someone else than who is signed in", () => {
  const post = (path: string, body: object) =>
    new NextRequest(`http://localhost${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mark: "bought", client: crypto.randomUUID(), seq: 1, ...body }),
    });

  it("is refused on a household list both may mark", async () => {
    const { owner, members, householdId } = await home(1);
    const listId = await sharedList(owner, householdId);
    await addItem({ userId: owner.id, householdId }, listId, crypto.randomUUID(), thing("Milk"));
    const { id: itemId } = await getPrisma().listItem.findFirstOrThrow({ where: { listId } });
    const mark = async () => (await getPrisma().listItem.findUniqueOrThrow({ where: { id: itemId } })).mark;
    await signedIn(members[0]);

    const refused = await householdPost(post("/api/household", { listId, itemId, owner: owner.id }));
    expect(refused.status).toBe(401);
    expect(await mark()).toBeNull();

    const taken = await householdPost(post("/api/household", { listId, itemId, owner: members[0].id }));
    expect(taken.status).toBe(200);
    expect(await mark()).toBe("bought");
  });

  it("is refused on a received list", async () => {
    const { me, them, id } = await oneSent();
    await acceptList(them.id, id);
    const { id: itemId } = await getPrisma().sentItem.findFirstOrThrow({ where: { sentListId: id } });
    await signedIn(them);
    const response = await shoppingPost(post("/api/shopping", { listId: id, itemId, owner: me.id }));
    expect(response.status).toBe(401);
    expect((await getPrisma().sentItem.findUniqueOrThrow({ where: { id: itemId } })).mark).toBeNull();
  });
});

describe("whose unsaved changes a store keeps", () => {
  type Store = Owned & { items: string[] };
  const empty = (): Store => ({ items: [] });
  const mine: Store = { owner: "a", viewer: "a", items: ["x"] };

  it("keeps them for their owner, also after nobody or an unknown one", () => {
    for (const viewer of ["a", null, undefined]) {
      expect(claimed({ ...mine, viewer }, "a", empty)).toEqual(mine);
    }
  });

  it("forgets them for someone else, also while the viewer is unknown", () => {
    for (const viewer of ["a", null, undefined]) {
      expect(claimed({ ...mine, viewer }, "b", empty)).toEqual({ owner: "b", viewer: "b", items: [] });
    }
  });

  it("keeps what was made before the owner was known", () => {
    expect(claimed({ items: ["x"] }, "a", empty)).toEqual(mine);
  });
});

describe("the manifest", () => {
  it.each(locales)("is in the asked language (%s)", async (lang) => {
    const response = manifest(ask(`/manifest?lang=${lang}`));
    expect(response.headers.get("content-type")).toBe("application/manifest+json");
    expect(await response.json()).toMatchObject({ lang, name: messages[lang].appName });
  });
});

describe("the names of the badges", () => {
  it.each(locales)("have a text with a number or its word for every count (%s)", (locale) => {
    for (const forms of Object.values(messages[locale].badges)) {
      for (const count of [1, 2, 3, 11, 100]) {
        const text = formatCount(locale, count, forms);
        expect(text).not.toContain("#");
        // Arabic has words of their own for one and two.
        if (locale === "en" || count > 2) expect(text).toMatch(/[0-9٠-٩]/);
      }
    }
  });
});
