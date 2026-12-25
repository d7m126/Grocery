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
import type { SendState, SentState } from "./state";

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

  revalidatePath("/sent");
  // Outside the try: redirect works by throwing.
  redirect("/sent?note=sent");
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
  try {
    result = await button.run(user.id, id);
  } catch (error) {
    console.error("Changing a sent list failed:", error);
    return { ...state, error: "unavailable" };
  }

  const overview = button.side === "/sent" ? "/sent" : "/inbox";
  // The page of a list that is gone could only say "not found".
  if (result !== "accepted" && result !== "answered") {
    revalidatePath(overview);
    redirect(`${overview}?note=${result}`);
  }

  revalidatePath(overview);
  revalidatePath(`${side}/${id}`);
  return result === "accepted" ? { ...state, done: result } : { ...state, error: result };
}
