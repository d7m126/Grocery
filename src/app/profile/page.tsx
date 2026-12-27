import type { Metadata } from "next";
import Link from "next/link";

import { formatContact } from "@/auth/phone";
import { requireUser } from "@/auth/session";
import { InstallApp } from "@/components/install-app";
import { NameForm } from "@/components/name-form";
import { PageOwner } from "@/components/page-owner";
import { SignOut } from "@/components/sign-out";
import { getMessages } from "@/i18n/server";

import styles from "./page.module.css";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getMessages()).profile.title };
}

export default async function ProfilePage() {
  const { id, phone, email, name } = await requireUser("/profile");
  const { profile } = await getMessages();

  return (
    <>
      <PageOwner userId={id} />
      <h1>{profile.title}</h1>
      <div className={styles.card}>
        <NameForm name={name} />
      </div>
      <Link href="/contacts" className={styles.link}>
        {profile.contacts}
      </Link>
      <div className={styles.card}>
        <p className={styles.label}>{phone ? profile.phone : profile.email}</p>
        <p className={styles.phone}>
          <bdi dir="ltr">{formatContact({ phone, email })}</bdi>
        </p>
      </div>
      <InstallApp />
      <SignOut />
    </>
  );
}
