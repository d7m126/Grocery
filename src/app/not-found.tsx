import type { Metadata } from "next";
import Link from "next/link";

import { getMessages } from "@/i18n/server";

import styles from "./message-page.module.css";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getMessages()).notFound.title };
}

export default async function NotFound() {
  const { notFound } = await getMessages();

  return (
    <>
      <h1>{notFound.title}</h1>
      <p>{notFound.text}</p>
      <Link href="/" className={styles.action}>
        {notFound.home}
      </Link>
    </>
  );
}
