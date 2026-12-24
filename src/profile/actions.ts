"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { safeReturnPath } from "@/auth/return-path";
import { requireSession } from "@/auth/session";
import { getPrisma } from "@/lib/prisma";

import { parseName } from "./name";
import type { NameState } from "./name-state";

/**
 * Saves the user's name. With a "next" field (the welcome page) it then goes
 * there; without one (the profile page) it stays.
 */
export async function saveNameAction(
  _previous: NameState,
  formData: FormData,
): Promise<NameState> {
  const next = formData.get("next");
  const { id } = await requireSession(typeof next === "string" ? next : "/profile");
  const value = formData.get("name");
  const input = typeof value === "string" ? value : "";
  const state: NameState = { id: Date.now(), name: input.slice(0, 500) };

  const result = parseName(input);
  if ("error" in result) return { ...state, error: result.error };

  try {
    await getPrisma().user.update({ where: { id }, data: { name: result.name } });
  } catch (error) {
    console.error("Saving the name failed:", error);
    return { ...state, error: "unavailable" };
  }

  // The layout too: the tabs are hidden until there is a name.
  revalidatePath("/", "layout");
  // Outside the try: redirect works by throwing.
  if (typeof next === "string") redirect(safeReturnPath(next));
  return { ...state, name: result.name, saved: true };
}
