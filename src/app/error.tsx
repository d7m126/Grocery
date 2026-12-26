"use client"; // Error boundaries must be client components.

import Link from "next/link";

import { useMessages } from "@/i18n/client";

import styles from "./message-page.module.css";

export default function ErrorPage({ retry }: Readonly<{ retry: () => void }>) {
  const { error, notFound } = useMessages();

  return (
    <>
      <h1>{error.title}</h1>
      <p>{error.text}</p>
      <button type="button" className={styles.action} onClick={() => retry()}>
        {error.retry}
      </button>
      {/* The tabs are missing when the session could not be checked. */}
      <p>
        <Link href="/">{notFound.home}</Link>
      </p>
    </>
  );
}
