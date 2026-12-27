import { createHash } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { signOut } from "@/auth/actions";
import { getCurrentUser, requireUser, startSession } from "@/auth/session";
import { getPrisma } from "@/lib/prisma";

import { fakeRequest, randomPhone } from "./auth-helpers";
import { resetSharedClient } from "./test-database";

let request = fakeRequest();
vi.mock("next/headers", () => ({
  cookies: async () => request.cookies,
  headers: async () => request.headers,
}));

beforeEach(() => {
  request = fakeRequest();
});

afterAll(resetSharedClient);

const DAY = 24 * 60 * 60_000;
const sha = (token: string) => createHash("sha256").update(token).digest("hex");
const newUser = () => getPrisma().user.create({ data: { phone: randomPhone() } });
const token = () => request.jar.get("session")!.value;
const row = () => getPrisma().session.findUnique({ where: { tokenHash: sha(token()) } });
const setExpiry = (inMs: number) =>
  getPrisma().session.update({
    where: { tokenHash: sha(token()) },
    data: { expiresAt: new Date(Date.now() + inMs) },
  });
const daysLeft = async () => ((await row())!.expiresAt.getTime() - Date.now()) / DAY;

describe("sessions", () => {
  it("stores only the hash of the token, for 30 days", async () => {
    const user = await newUser();

    await startSession(user.id);

    const sessions = await getPrisma().session.findMany({ where: { userId: user.id } });
    expect(sessions).toHaveLength(1);
    expect(sessions[0].tokenHash).toBe(sha(token()));
    expect(JSON.stringify(sessions)).not.toContain(token());
    expect(await daysLeft()).toBeGreaterThan(29.99);
    expect(await daysLeft()).toBeLessThanOrEqual(30);
    expect(request.jar.get("session")!.options).toMatchObject({
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 2_592_000,
    });
    expect(await getCurrentUser()).toEqual({ id: user.id, phone: user.phone, email: null, name: null });
  });

  it("makes a new token at every sign-in and ends the old session", async () => {
    const user = await newUser();
    await startSession(user.id);
    const first = token();

    await startSession(user.id);

    expect(token()).not.toBe(first);
    expect(await getPrisma().session.count({ where: { userId: user.id } })).toBe(1);
    request.cookies.set("session", first);
    expect(await getCurrentUser()).toBeNull();
  });

  it("extends a session at most once a day", async () => {
    await startSession((await newUser()).id);

    await setExpiry(30 * DAY - 23 * 60 * 60_000);
    const before = (await row())!.expiresAt;
    await getCurrentUser();
    expect((await row())!.expiresAt).toEqual(before);

    await setExpiry(30 * DAY - 25 * 60 * 60_000);
    await getCurrentUser();
    expect(await daysLeft()).toBeGreaterThan(29.99);
  });

  it("rejects an expired session and does not revive it", async () => {
    await startSession((await newUser()).id);
    await setExpiry(-1000);

    expect(await getCurrentUser()).toBeNull();
    // It may already have been cleaned up by another test file.
    expect((await row())?.expiresAt.getTime() ?? 0).toBeLessThan(Date.now());
  });

  it("rejects a deleted, unknown or missing token", async () => {
    expect(await getCurrentUser()).toBeNull();
    request.cookies.set("session", "made-up");
    expect(await getCurrentUser()).toBeNull();

    await startSession((await newUser()).id);
    await getPrisma().session.delete({ where: { tokenHash: sha(token()) } });
    expect(await getCurrentUser()).toBeNull();

    // The stored hash is not itself a token.
    await startSession((await newUser()).id);
    request.cookies.set("session", sha(token()));
    expect(await getCurrentUser()).toBeNull();
  });

  it("sends visitors to sign in, remembering the page", async () => {
    await expect(requireUser("/inbox")).rejects.toMatchObject({
      digest: expect.stringContaining(";/sign-in?next=%2Finbox;"),
    });
  });

  it("deletes the row and the cookie on sign-out", async () => {
    const user = await newUser();
    await startSession(user.id);

    await expect(signOut()).rejects.toMatchObject({
      digest: expect.stringContaining(";/sign-in;"),
    });

    expect(request.jar.has("session")).toBe(false);
    expect(await getPrisma().session.count({ where: { userId: user.id } })).toBe(0);
  });
});
