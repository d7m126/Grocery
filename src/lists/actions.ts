"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireUser } from "@/auth/session";

import { parseItem, parseListName } from "./item";
import { addItem, createList, deleteList, isId, removeItem, renameList, updateItem } from "./lists";
import type { ListIntent, ListState, NewListState } from "./state";

// Longer than anything allowed, so that cutting never makes text acceptable.
const text = (formData: FormData, name: string) => {
  const value = formData.get(name);
  return typeof value === "string" ? value.slice(0, 2000) : "";
};

const intents: readonly string[] = ["rename", "deleteList", "add", "edit", "remove"];

export async function createListAction(
  _previous: NewListState,
  formData: FormData,
): Promise<NewListState> {
  const user = await requireUser("/");
  const input = text(formData, "name");
  const state: NewListState = { id: Date.now(), name: input, key: text(formData, "key") };

  const parsed = parseListName(input);
  if ("error" in parsed) return { ...state, error: parsed.error };

  let result;
  try {
    result = await createList(user.id, state.key, parsed.name);
  } catch (error) {
    console.error("Creating a list failed:", error);
    return { ...state, error: "unavailable" };
  }
  if ("error" in result) return { ...state, error: result.error };

  revalidatePath("/");
  // Outside the try: redirect works by throwing.
  redirect(`/lists/${result.id}`);
}

/** Every button of a list page. The previous state is not trusted. */
export async function listAction(_previous: ListState, formData: FormData): Promise<ListState> {
  const listId = text(formData, "listId");
  const user = await requireUser(isId(listId) ? `/lists/${listId}` : "/");
  // Sent by JavaScript with an item: it was typed by whoever is named here, and
  // is not for someone who has signed in since.
  const owner = text(formData, "owner");
  if (owner && owner !== user.id) redirect("/");

  const intent = text(formData, "intent");
  const itemId = text(formData, "itemId");
  const values = {
    name: text(formData, "name"),
    quantity: text(formData, "quantity"),
    unit: text(formData, "unit"),
    note: text(formData, "note"),
  };
  const state: ListState = {
    id: Date.now(),
    intent: intents.includes(intent) ? (intent as ListIntent) : undefined,
    itemId,
    values,
    // Only the add form sends one; the others get a new one for it.
    key: text(formData, "key") || randomUUID(),
  };

  let result;
  try {
    if (intent === "rename") {
      const parsed = parseListName(values.name);
      result = "error" in parsed ? parsed.error : await renameList(user.id, listId, parsed.name);
    } else if (intent === "add" || intent === "edit") {
      const parsed = parseItem(values);
      if ("error" in parsed) result = parsed.error;
      else if (intent === "add") result = await addItem(user.id, listId, state.key, parsed.item);
      else result = await updateItem(user.id, listId, itemId, parsed.item);
    } else if (intent === "remove") {
      result = await removeItem(user.id, listId, itemId);
    } else if (intent === "deleteList") {
      result = await deleteList(user.id, listId);
    } else {
      result = "unavailable" as const;
    }
  } catch (error) {
    console.error("Changing a list failed:", error);
    return { ...state, error: "unavailable" };
  }

  // Nothing is revalidated when the list is gone: the page would turn into
  // "not found" before the message could be read.
  if (result === "listGone") return { ...state, error: result };

  revalidatePath("/");
  revalidatePath(`/lists/${listId}`);
  if (result === "deleted") redirect("/");

  if (result === "added") return { ...state, done: result, key: randomUUID() };
  return result === "renamed" || result === "saved" || result === "removed"
    ? { ...state, done: result }
    : { ...state, error: result };
}
