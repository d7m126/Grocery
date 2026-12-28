"use client";

import Link from "next/link";

import { useMessages } from "@/i18n/client";

import { BackIcon } from "./icons";
import styles from "./page-header.module.css";

/** The top of a signed-in page. `children` is its title, the page's one h1. */
export function PageHeader({
  back,
  end,
  children,
}: Readonly<{ back?: string; end?: React.ReactNode; children: React.ReactNode }>) {
  const messages = useMessages();

  return (
    <header className={styles.header}>
      {back && (
        <Link href={back} className={styles.back} aria-label={messages.back}>
          <BackIcon />
        </Link>
      )}
      <h1>{children}</h1>
      {end}
    </header>
  );
}
