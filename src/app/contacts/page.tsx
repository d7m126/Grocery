import type { Metadata } from "next";

import { countryOptions } from "@/auth/countries";
import { defaultCountry, formatPhone } from "@/auth/phone";
import { requireUser } from "@/auth/session";
import { PageHeader } from "@/components/page-header";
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
  const { contacts: texts } = await getMessages();
  const { incoming, outgoing, contacts, blocked } = await contactsOverview(user);

  // Numbers are formatted here: the browser does not get the phone library.
  const formatted = <T extends { phone: string }>(rows: T[]) =>
    rows.map((row) => ({ ...row, phone: formatPhone(row.phone) }));

  return (
    <>
      <PageOwner userId={user.id} />
      <PageHeader back="/profile">{texts.title}</PageHeader>
      <ContactsView
        countries={countryOptions(locale)}
        defaultCountry={defaultCountry}
        incoming={formatted(incoming)}
        outgoing={formatted(outgoing)}
        contacts={formatted(contacts).sort((a, b) => a.name.localeCompare(b.name, locale))}
        blocked={formatted(blocked)}
      />
    </>
  );
}
