"use client";

import { useEffect, useId, useRef, type RefObject } from "react";

import styles from "./sheet.module.css";

/**
 * A modal sheet at the bottom of the screen. Escape closes it, and the focus
 * returns to `opener`. Without JavaScript it is simply part of the page. While
 * `locked` it stays open.
 */
export function Sheet({
  open,
  onClose,
  opener,
  title,
  locked = false,
  children,
}: Readonly<{
  open: boolean;
  onClose: () => void;
  opener: RefObject<HTMLElement | null>;
  title: string;
  locked?: boolean;
  children: React.ReactNode;
}>) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();

  useEffect(() => {
    const sheet = dialog.current!;
    if (open && !sheet.open) sheet.showModal();
    else if (!open && sheet.open) sheet.close();
  }, [open]);

  return (
    <dialog
      ref={dialog}
      className={styles.sheet}
      aria-labelledby={id}
      onKeyDown={(event) => {
        if (locked && event.key === "Escape") event.preventDefault();
      }}
      onCancel={(event) => {
        if (locked) event.preventDefault();
      }}
      onClose={() => {
        // A browser may close it even so, such as on a second Escape.
        if (locked && open) return dialog.current!.showModal();
        opener.current?.focus();
        onClose();
      }}
    >
      <h2 id={id} className={styles.title}>
        {title}
      </h2>
      {children}
    </dialog>
  );
}
