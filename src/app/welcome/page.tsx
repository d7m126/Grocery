import type { Metadata } from "next";
import { redirect } from "next/navigation";

import styles from "@/app/profile/page.module.css";
import { signOut } from "@/auth/actions";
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

  const { name, profile } = await getMessages();

  return (
    <>
      <h1>{name.welcomeTitle}</h1>
      <p>{name.welcomeText}</p>
      <div className={styles.card}>
        <NameForm name="" next={next} />
      </div>
      {/* The way back, such as after signing in with the wrong number. */}
      <form action={signOut}>
        <button type="submit" className={styles.signOut}>
          {profile.signOut}
        </button>
      </form>
    </>
  );
}
