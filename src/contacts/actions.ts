"use server";

import { revalidatePath } from "next/cache";

import { parseMobile, toCountry } from "@/auth/phone";
import { requireUser } from "@/auth/session";

import {
  acceptRequest,
  addContact,
  blockContact,
  blockSender,
  cancelRequest,
  declineRequest,
  removeContact,
  unblock,
} from "./contacts";
import type { ContactsState } from "./state";

const byId = {
  accept: acceptRequest,
  decline: declineRequest,
  cancel: cancelRequest,
  remove: removeContact,
  blockSender,
  blockContact,
  unblock,
} as const;

const successes = [
  "sent",
  "nowContacts",
  "accepted",
  "declined",
  "cancelled",
  "removed",
  "blocked",
  "unblocked",
] as const;

const isSuccess = (result: string): result is (typeof successes)[number] =>
  (successes as readonly string[]).includes(result);

const text = (formData: FormData, name: string) => {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
};

/** Every button of the contacts page. The previous state is not trusted. */
export async function contactsAction(
  _previous: ContactsState,
  formData: FormData,
): Promise<ContactsState> {
  const user = await requireUser("/contacts");
  const intent = text(formData, "intent");
  const adding = intent === "add";
  const country = toCountry(formData.get("country"));
  const input = text(formData, "phone").slice(0, 40);
  const state: ContactsState = { id: Date.now(), country, phone: "", adding };

  let result;
  try {
    if (adding) {
      const phone = parseMobile(input, country);
      result = phone ? await addContact(user, phone) : ("invalidPhone" as const);
    } else if (Object.hasOwn(byId, intent)) {
      result = await byId[intent as keyof typeof byId](user, text(formData, "id"));
    } else {
      result = "notFound" as const;
    }
  } catch (error) {
    console.error("Changing contacts failed:", error);
    return { ...state, phone: input, error: "unavailable" };
  }

  revalidatePath("/contacts");
  return isSuccess(result)
    ? { ...state, done: result }
    : { ...state, phone: input, error: result };
}
