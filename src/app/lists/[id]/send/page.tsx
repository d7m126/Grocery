import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "next/link";

import styles from "@/app/lists/lists.module.css";
import NotFound from "@/app/not-found";
import form from "@/app/sign-in/sign-in-form.module.css";
import { formatContact } from "@/auth/phone";
import { requireUser } from "@/auth/session";
import { PageOwner } from "@/components/page-owner";
import { listContacts } from "@/contacts/contacts";
import { getLocale, getMessages } from "@/i18n/server";
import { formatCount } from "@/lists/format";
import { getHouseholdList, getList, isId } from "@/lists/lists";

import { SendForm } from "./send-form";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getMessages()).sending.title };
}

export default async function SendPage({ params }: Readonly<{ params: Promise<{ id: string }> }>) {
  const { id } = await params;
  const user = await requireUser(isId(id) ? `/lists/${id}/send` : "/");
  // One's own list, or one of the household's.
  const mine = await getList(user.id, id);
  const list = mine ?? (await getHouseholdList(user.id, id));
  if (!list) {
    return (
      <>
        <PageOwner userId={user.id} />
        <NotFound />
      </>
    );
  }
  const locale = await getLocale();
  const { sending: texts, lists } = await getMessages();
  const contacts = (await listContacts(user.id))
    .map((person) => ({ id: person.id, name: person.name, phone: formatContact(person) }))
    .sort((a, b) => a.name.localeCompare(b.name, locale));

  return (
    <>
      <PageOwner userId={user.id} />
      <Link href={`${mine ? "" : "/household"}/lists/${list.id}`} className={styles.back}>
        {texts.back}
      </Link>
      <h1>{texts.title}</h1>
      <p className={styles.wrap}>
        <bdi>{list.name}</bdi>
        {" · "}
        {formatCount(locale, list.items.length, lists.itemCount)}
      </p>
      {list.items.length === 0 ? (
        <p className={form.hint}>{texts.empty}</p>
      ) : (
        <SendForm listId={list.id} newKey={randomUUID()} contacts={contacts} />
      )}
    </>
  );
}
