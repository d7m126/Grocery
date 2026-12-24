import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { safeReturnPath } from "@/auth/return-path";
import { requireSession } from "@/auth/session";
import { NameForm } from "@/components/name-form";
import { getMessages } from "@/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getMessages()).name.welcomeTitle };
}

export default async function WelcomePage({
  searchParams,
}: Readonly<{ searchParams: Promise<{ next?: string | string[] }> }>) {
  const next = safeReturnPath((await searchParams).next);
  const user = await requireSession(next);
  if (user.name !== null) redirect(next);

  const { name } = await getMessages();

  return (
    <>
      <h1>{name.welcomeTitle}</h1>
      <p>{name.welcomeText}</p>
      <NameForm name="" next={next} />
    </>
  );
}
