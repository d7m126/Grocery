import type { Metadata } from "next";
import Link from "next/link";

import { countryOptions } from "@/auth/countries";
import { defaultCountry, formatContact, formatPhone } from "@/auth/phone";
import styles from "@/app/lists/lists.module.css";
import { requireUser } from "@/auth/session";
import { PageOwner } from "@/components/page-owner";
import { contactsOverview } from "@/contacts/contacts";
import { getLocale, getMessages } from "@/i18n/server";

import { ContactsView } from "./contacts-view";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getMessages()).contacts.title };
}

export default async function ContactsPage() {
  const user = await requireUser("/contacts");
  const locale = await getLocale();
  const { contacts: texts, profile } = await getMessages();
  const { incoming, outgoing, contacts, blocked } = await contactsOverview(user);

  // Numbers are formatted here: the browser does not get the phone library.
  // Someone without a number is shown with their email.
  const formatted = <T extends { phone: string | null; email: string | null }>(rows: T[]) =>
    rows.map(({ email, ...row }) => ({ ...row, phone: formatContact({ ...row, email }) }));

  return (
    <>
      <PageOwner userId={user.id} />
      <Link href="/profile" className={styles.back}>
        {profile.title}
      </Link>
      <h1>{texts.title}</h1>
      <ContactsView
        countries={countryOptions(locale)}
        defaultCountry={defaultCountry}
        incoming={formatted(incoming)}
        outgoing={outgoing.map((row) => ({ ...row, phone: formatPhone(row.phone) }))}
        contacts={formatted(contacts).sort((a, b) => a.name.localeCompare(b.name, locale))}
        blocked={formatted(blocked)}
      />
    </>
  );
}
