"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireUser } from "@/auth/session";
import { listContacts } from "@/contacts/contacts";
import { isId } from "@/lists/lists";

import {
  acceptList,
  cancelList,
  declineList,
  removeReceived,
  removeSent,
  sendList,
} from "./sent";
import { finishList, markItem, reopenList } from "./shopping";
import type { SendState, SentState, ShopState } from "./state";

const text = (formData: FormData, name: string) => {
  const value = formData.get(name);
  return typeof value === "string" ? value.slice(0, 100) : "";
};

export async function sendAction(_previous: SendState, formData: FormData): Promise<SendState> {
  const listId = text(formData, "listId");
  const user = await requireUser(isId(listId) ? `/lists/${listId}/send` : "/");
  const to = formData.getAll("to").filter((value) => typeof value === "string");
  const state: SendState = { id: Date.now(), to };

  let result;
  let person;
  try {
    result = await sendList(user, listId, to, text(formData, "key"));
    if (typeof result === "object") {
      const { waitingLimit } = result;
      person = (await listContacts(user.id)).find(({ id }) => id === waitingLimit)?.name;
    }
  } catch (error) {
    console.error("Sending a list failed:", error);
    return { ...state, error: "unavailable" };
  }
  if (typeof result === "object") return { ...state, error: "waitingLimit", person };
  // The person has to go from the choices.
  if (result === "notContact") revalidatePath(`/lists/${listId}/send`);
  // Otherwise nothing is revalidated on an error: the page would change under
  // the message.
  if (result !== "sent") return { ...state, error: result };

  revalidatePath("/");
  // Outside the try: redirect works by throwing.
  const recipients = new URLSearchParams(to.map((id) => ["to", id.toLowerCase()]));
  redirect(`/sent/done?${recipients}`);
}

const buttons = {
  accept: { side: "/inbox/list", run: acceptList },
  decline: { side: "/inbox/list", run: declineList },
  remove: { side: "/inbox/list", run: removeReceived },
  cancel: { side: "/sent", run: cancelList },
  clear: { side: "/sent", run: removeSent },
} as const;

/** Every button of a received or sent list. The previous state is not trusted. */
export async function sentAction(_previous: SentState, formData: FormData): Promise<SentState> {
  const id = text(formData, "id");
  const intent = text(formData, "intent");
  const button = Object.hasOwn(buttons, intent) ? buttons[intent as keyof typeof buttons] : null;
  const side = button?.side ?? "/inbox/list";
  const user = await requireUser(isId(id) ? `${side}/${id}` : "/inbox");
  const state: SentState = { id: Date.now() };
  if (!button) return { ...state, error: "unavailable" };

  let result;
  let unfinished = false;
  try {
    result = await button.run(user.id, id, () => (unfinished = true));
  } catch (error) {
    console.error("Changing a sent list failed:", error);
    return { ...state, error: "unavailable" };
  }

  const history = button.side === "/sent" ? "/sent" : "/inbox";
  revalidatePath("/");
  revalidatePath(history);
  // The page of a list that is gone could only say "not found". Removing a
  // finished or declined list is said in History, where it was; what else ends
  // here is said on Lists.
  if (result !== "accepted" && result !== "answered") {
    redirect(`${result === "removed" && !unfinished ? history : "/"}?note=${result}`);
  }

  revalidatePath(`${side}/${id}`);
  // Set where accepting is followed by the list itself.
  if (result === "accepted" && text(formData, "open")) redirect(`${side}/${id}`);
  return result === "accepted" ? { ...state, done: result } : { ...state, error: result };
}

/**
 * Finishing and reopening, and marking when the page has no JavaScript. The
 * previous state is not trusted.
 */
export async function shopAction(_previous: ShopState, formData: FormData): Promise<ShopState> {
  const id = text(formData, "id");
  const intent = text(formData, "intent");
  const path = isId(id) ? `/inbox/list/${id}` : "/inbox";
  const user = await requireUser(path);
  const state: ShopState = { id: Date.now() };

  let result;
  try {
    if (intent === "finish") {
      result = await finishList(user.id, id, Number(text(formData, "unmarked")) || 0);
    } else if (intent === "reopen") {
      result = await reopenList(user.id, id);
    } else {
      const mark = text(formData, "mark");
      if (intent !== "mark" || (mark !== "" && mark !== "bought" && mark !== "unavailable")) {
        return { ...state, error: "unavailable" };
      }
      const marked = await markItem(user.id, id, text(formData, "itemId"), mark || null);
      if (marked === "gone") result = marked;
      else result = "version" in marked ? ("marked" as const) : ("finished" as const);
    }
  } catch (error) {
    console.error("Shopping a list failed:", error);
    return { ...state, error: "unavailable" };
  }

  revalidatePath("/");
  revalidatePath("/inbox");
  if (result === "gone") redirect("/?note=gone");
  revalidatePath(path);
  if (result === "unmarked") return { ...state, error: result };
  // "finished" answers both finishing and a mark that came too late.
  if (result === "finished" && intent === "mark") return { ...state, error: "refused" };
  return result === "marked" ? state : { ...state, done: result };
}
