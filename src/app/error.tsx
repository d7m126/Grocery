"use client"; // Error boundaries must be client components.

import { useMessages } from "@/i18n/client";

import styles from "./message-page.module.css";

export default function ErrorPage({ retry }: Readonly<{ retry: () => void }>) {
  const { error } = useMessages();

  return (
    <>
      <h1>{error.title}</h1>
      <p>{error.text}</p>
      <button type="button" className={styles.action} onClick={() => retry()}>
        {error.retry}
      </button>
    </>
  );
}
