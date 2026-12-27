import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { safeReturnPath, welcomePath } from "@/auth/return-path";
import { requireUser, startSession } from "@/auth/session";
import { getPrisma } from "@/lib/prisma";
import { saveNameAction } from "@/profile/actions";
import { parseName } from "@/profile/name";

import { fakeRequest, randomPhone } from "./auth-helpers";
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

describe("names", () => {
  it.each([
    ["  Sara  ", "Sara"],
    ["a", "a"],
    ["a".repeat(50), "a".repeat(50)],
    ["مُحَمَّد ".repeat(5).trim(), "مُحَمَّد ".repeat(5).trim().normalize("NFC")],
    ["مُ".repeat(50), "مُ".repeat(50)],
    ["👨‍👩‍👧".repeat(10), "👨‍👩‍👧".repeat(10)],
    ["\u200fسارة\u200e\u061c", "سارة"],
    ["<b>Sara</b>", "<b>Sara</b>"],
    // The blank Braille pattern is kept when something else is visible.
    ["Sa\u2800ra", "Sa\u2800ra"],
    ["\u2800Sara", "\u2800Sara"],
    ["سارة\u2800", "سارة\u2800"],
    ["\u2800a\u2800", "\u2800a\u2800"],
  ])("accepts %j", (input, name) => {
    expect(parseName(input)).toEqual({ name });
  });

  it.each(["", "   ", "\u200b", "\u200e\u200f", "\u3164", "\u0301", "\u00a0\u2003", "\u2800", "\u2800\u2800\u2800", " \u2800 \u2800 ", "\u2800\u200b"])(
    "asks for a name for %j",
    (input) => {
      expect(parseName(input)).toEqual({ error: "required" });
    },
  );

  it.each([..."\u0000\u0007\n\t\u007f\u0085\u2028\u2029\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069"])(
    "rejects a name with %j inside",
    (char) => {
      expect(parseName(`Sa${char}ra`)).toEqual({ error: "invalid" });
    },
  );

  it("limits visible characters and hidden marks", () => {
    expect(parseName("a".repeat(51))).toEqual({ error: "tooLong" });
    expect(parseName("مُ".repeat(51))).toEqual({ error: "tooLong" });
    expect(parseName(`a${"\u0301".repeat(300)}`)).toEqual({ error: "tooLong" });
  });
});

describe("return paths around /welcome", () => {
  it("stay on this site", () => {
    expect(welcomePath("/contacts")).toBe("/welcome?next=%2Fcontacts");
    for (const bad of ["/", "//evil.com", "https://evil.com", "/\\evil.com", "/welcome", "/welcome?next=/x"]) {
      expect(welcomePath(bad), bad).toBe("/welcome");
      expect(safeReturnPath(bad), bad).toBe("/");
    }
  });
});

const signedIn = async (name: string | null = null) => {
  const user = await getPrisma().user.create({ data: { phone: randomPhone(), name } });
  await startSession(user.id);
  return user;
};
const save = (fields: Record<string, string>) => {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return saveNameAction({ id: 0, name: "" }, form);
};
const stored = async (id: string) =>
  (await getPrisma().user.findUniqueOrThrow({ where: { id } })).name;
const redirectTo = (path: string) => ({ digest: expect.stringContaining(`;${path};`) });

describe("saving a name", () => {
  it("is required before a page, then guaranteed", async () => {
    const user = await signedIn();
    await expect(requireUser("/inbox")).rejects.toMatchObject(redirectTo("/welcome?next=%2Finbox"));

    await expect(save({ name: " Sara ", next: "/inbox" })).rejects.toMatchObject(redirectTo("/inbox"));

    expect(await stored(user.id)).toBe("Sara");
    expect(await requireUser("/inbox")).toEqual({ id: user.id, phone: user.phone, email: null, name: "Sara" });
  });

  it("never redirects to another site", async () => {
    for (const next of ["//evil.com", "https://evil.com", "/\\evil.com", "/welcome"]) {
      request = fakeRequest();
      await signedIn();
      await expect(save({ name: "Sara", next })).rejects.toMatchObject(redirectTo("/"));
    }
  });

  it("stays on the profile page and can change the name", async () => {
    const user = await signedIn("Old");

    expect(await save({ name: "New" })).toMatchObject({ saved: true, name: "New" });

    expect(await stored(user.id)).toBe("New");
  });

  it("keeps the old name and the input when invalid", async () => {
    const user = await signedIn("Old");
    for (const [name, error] of [["  ", "required"], ["a".repeat(51), "tooLong"], ["a\u202eb", "invalid"]]) {
      expect(await save({ name })).toMatchObject({ error, name });
    }
    expect(await stored(user.id)).toBe("Old");
  });

  it("needs a session", async () => {
    await expect(save({ name: "Sara" })).rejects.toMatchObject(redirectTo("/sign-in?next=%2Fprofile"));
  });
});
