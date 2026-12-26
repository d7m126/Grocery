"use server";

import { revalidatePath } from "next/cache";

import { requireUser } from "@/auth/session";
import { parseListName } from "@/lists/item";
import { clearBought, isId, markHouseholdItem } from "@/lists/lists";

import {
  acceptInvite,
  cancelInvite,
  createHousehold,
  declineInvite,
  householdOf,
  invite,
  leaveHousehold,
  removeMember,
} from "./household";
import type { HouseholdListState, HouseholdState } from "./state";

// Longer than anything allowed, so that cutting never makes text acceptable.
const text = (formData: FormData, name: string) => {
  const value = formData.get(name);
  return typeof value === "string" ? value.slice(0, 2000) : "";
};

const successes = ["created", "invited", "cancelled", "accepted", "declined", "left", "removed"] as const;

const isSuccess = (result: string): result is (typeof successes)[number] =>
  (successes as readonly string[]).includes(result);

/** What each answer of the functions is called on the page. */
const errorNames = {
  gone: "notFound",
  notContact: "notContact",
  alreadyMember: "alreadyMember",
  full: "full",
  waitingLimit: "waitingLimit",
  dailyLimit: "dailyLimit",
  inHousehold: "inHousehold",
  lastMember: "lastMember",
} as const;

/** Every button of the household page. The previous state is not trusted. */
export async function householdAction(
  _previous: HouseholdState,
  formData: FormData,
): Promise<HouseholdState> {
  const user = await requireUser("/household");
  const intent = text(formData, "intent");
  const id = text(formData, "id");
  const householdId = text(formData, "household");
  const name = text(formData, "name");
  const creating = intent === "create";
  const state: HouseholdState = { id: Date.now(), name: "", creating };

  let result;
  try {
    if (creating) {
      const parsed = parseListName(name);
      if ("error" in parsed) {
        const errors = {
          listNameRequired: "nameRequired",
          listNameTooLong: "nameTooLong",
          nameInvalid: "nameInvalid",
        } as const;
        return { ...state, name, error: errors[parsed.error] };
      }
      result = await createHousehold(user.id, text(formData, "key"), parsed.name);
    } else if (intent === "invite") {
      result = await invite(user, householdId, id, text(formData, "key"));
    } else if (intent === "cancel") {
      result = await cancelInvite(user.id, id);
    } else if (intent === "accept") {
      result = await acceptInvite(user, id, householdId);
    } else if (intent === "decline") {
      result = await declineInvite(user.id, id);
    } else if (intent === "leave") {
      result = await leaveHousehold(user.id, householdId, text(formData, "last") === "1");
    } else if (intent === "remove") {
      result = await removeMember(user.id, householdId, id);
    } else {
      result = "gone" as const;
    }
  } catch (error) {
    console.error("Changing a household failed:", error);
    return { ...state, name, error: "unavailable" };
  }

  revalidatePath("/household");
  return isSuccess(result)
    ? { ...state, done: result }
    : { ...state, name, error: errorNames[result] };
}

/**
 * Clearing bought items, and marking when the page has no JavaScript. The
 * previous state is not trusted.
 */
export async function householdListAction(
  _previous: HouseholdListState,
  formData: FormData,
): Promise<HouseholdListState> {
  const listId = text(formData, "listId");
  const path = isId(listId) ? `/household/lists/${listId}` : "/household";
  const user = await requireUser(path);
  const state: HouseholdListState = { id: Date.now() };
  const intent = text(formData, "intent");

  let result;
  try {
    const householdId = await householdOf(user.id);
    const shelf = householdId ? { userId: user.id, householdId } : null;
    const mark = text(formData, "mark");
    if (!shelf) {
      result = "listGone" as const;
    } else if (intent === "clear") {
      const seen = formData.getAll("itemId").map(String);
      result = await clearBought(shelf, listId, seen);
    } else if (intent === "mark" && (mark === "" || mark === "bought" || mark === "unavailable")) {
      const marked = await markHouseholdItem(shelf, listId, text(formData, "itemId"), mark || null);
      if (marked === "gone") result = "listGone" as const;
      else result = marked === "itemGone" ? marked : ("marked" as const);
    } else {
      return { ...state, error: "unavailable" };
    }
  } catch (error) {
    console.error("Changing a household list failed:", error);
    return { ...state, error: "unavailable" };
  }

  // Nothing is revalidated when the list is gone, as in listAction.
  if (result === "listGone") return { ...state, error: result };
  revalidatePath("/household");
  revalidatePath(path);
  if (result === "itemGone") return { ...state, error: result };
  return result === "cleared" ? { ...state, done: result } : state;
}
