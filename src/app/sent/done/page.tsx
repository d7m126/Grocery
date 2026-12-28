import type { Metadata } from "next";
import Link from "next/link";

import form from "@/app/sign-in/sign-in-form.module.css";
import { requireUser } from "@/auth/session";
import big from "@/components/buttons.module.css";
import { CheckIcon } from "@/components/icons";
import { PageHeader } from "@/components/page-header";
import { PageOwner } from "@/components/page-owner";
import { listContacts } from "@/contacts/contacts";
import { getLocale, getMessages } from "@/i18n/server";
import { formatCount } from "@/lists/format";
import { newestSentTo } from "@/sending/sent";

import styles from "./page.module.css";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getMessages()).sending.after.title };
}

/** Where sending a list leads. `to` in the address says who got it. */
export default async function SentDonePage({
  searchParams,
}: Readonly<{ searchParams: Promise<{ to?: string | string[] }> }>) {
  const user = await requireUser("/");
  const locale = await getLocale();
  const { sending } = await getMessages();
  const texts = sending.after;

  // The address is anyone's to write: only the user's own contacts are named.
  const { to } = await searchParams;
  const ids = [...new Set(typeof to === "string" ? [to] : (to ?? []))];
  const contacts = new Map((await listContacts(user.id)).map((person) => [person.id, person]));
  const people = ids.every((id) => contacts.has(id)) ? ids.map((id) => contacts.get(id)!) : [];
  const single = people.length === 1 ? people[0] : undefined;
  const list = single && (await newestSentTo(user.id, single.id));
  // Without a list there, as after cancelling, nothing says that it was sent.
  const one = list ? single : undefined;
  const [before, after] = texts.one.split("%");

  return (
    <>
      <PageOwner userId={user.id} />
      <PageHeader>{texts.title}</PageHeader>
      <div className={styles.done}>
        <span className={styles.circle}>
          <CheckIcon />
        </span>
        <h2>
          {one ? (
            <>
              {before}
              <bdi>{one.name}</bdi>
              {after}
            </>
          ) : people.length > 1 ? (
            formatCount(locale, people.length, texts.many)
          ) : (
            texts.unknown
          )}
        </h2>
        <p>{one ? texts.textOne : texts.textMany}</p>
        {list && (
          <Link href={`/sent/${list}`} className={`${form.primary} ${big.big}`}>
            {texts.follow}
          </Link>
        )}
        <Link href="/" className={`${form.secondary} ${big.big}`}>
          {texts.back}
        </Link>
      </div>
    </>
  );
}
