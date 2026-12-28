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
  // Set when "for the household" is chosen: the list is then the household's.
  const household = text(formData, "household");
  const user = await requireUser("/lists/new");
  const input = text(formData, "name");
  const state: NewListState = {
    id: Date.now(),
    name: input,
    household,
    key: text(formData, "key"),
  };

  const parsed = parseListName(input);
  if ("error" in parsed) return { ...state, error: parsed.error };

  let result;
  try {
    const shelf = household ? { userId: user.id, householdId: household } : user.id;
    result = await createList(shelf, state.key, parsed.name);
  } catch (error) {
    console.error("Creating a list failed:", error);
    return { ...state, error: "unavailable" };
  }
  if ("error" in result) {
    const full = household && result.error === "listLimit";
    return { ...state, error: full ? "householdListLimit" : result.error };
  }

  revalidatePath(household ? "/household" : "/");
  // Outside the try: redirect works by throwing.
  redirect(household ? `/household/lists/${result.id}` : `/lists/${result.id}`);
}

/** Every button of a list page. The previous state is not trusted. */
export async function listAction(_previous: ListState, formData: FormData): Promise<ListState> {
  const listId = text(formData, "listId");
  // Set on the page of a household list.
  const household = text(formData, "household");
  const overview = household ? "/household" : "/";
  const path = `${household ? "/household" : ""}/lists/${listId}`;
  const user = await requireUser(isId(listId) ? path : overview);
  const shelf = household ? { userId: user.id, householdId: household } : user.id;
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
      result = "error" in parsed ? parsed.error : await renameList(shelf, listId, parsed.name);
    } else if (intent === "add" || intent === "edit") {
      const parsed = parseItem(values);
      if ("error" in parsed) result = parsed.error;
      else if (intent === "add") result = await addItem(shelf, listId, state.key, parsed.item);
      else result = await updateItem(shelf, listId, itemId, parsed.item);
    } else if (intent === "remove") {
      result = await removeItem(shelf, listId, itemId);
    } else if (intent === "deleteList") {
      result = await deleteList(shelf, listId);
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

  revalidatePath(overview);
  revalidatePath(path);
  if (result === "deleted") redirect(overview);

  if (result === "added") return { ...state, done: result, key: randomUUID() };
  return result === "renamed" || result === "saved" || result === "removed"
    ? { ...state, done: result }
    : { ...state, error: result };
}
