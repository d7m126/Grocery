import type { Metadata } from "next";

import { signOut } from "@/auth/actions";
import { formatPhone } from "@/auth/phone";
import { requireUser } from "@/auth/session";
import { getMessages } from "@/i18n/server";

import styles from "./page.module.css";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getMessages()).profile.title };
}

export default async function ProfilePage() {
  const { phone } = await requireUser("/profile");
  const { profile } = await getMessages();

  return (
    <>
      <h1>{profile.title}</h1>
      <div className={styles.card}>
        <p className={styles.label}>{profile.phone}</p>
        <p className={styles.phone}>
          <bdi dir="ltr">{formatPhone(phone)}</bdi>
        </p>
      </div>
      <form action={signOut}>
        <button type="submit" className={styles.signOut}>
          {profile.signOut}
        </button>
      </form>
    </>
  );
}
