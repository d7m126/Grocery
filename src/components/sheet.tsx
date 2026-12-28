"use client";

import {
  useEffect,
  useId,
  useRef,
  type MouseEvent,
  type RefObject,
} from "react";

import styles from "./sheet.module.css";

/** The backdrop belongs to the dialog; beyond its box is outside. */
function isOutside({ target, currentTarget, clientX, clientY }: MouseEvent<HTMLDialogElement>) {
  if (target !== currentTarget) return false;
  const box = currentTarget.getBoundingClientRect();
  return clientY < box.top || clientY > box.bottom || clientX < box.left || clientX > box.right;
}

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
  dismiss,
  children,
}: Readonly<{
  open: boolean;
  onClose: () => void;
  opener: RefObject<HTMLElement | null>;
  title: string;
  locked?: boolean;
  /**
   * The name of a button to close it; with it, a tap outside closes it too,
   * unless something has been changed in it.
   */
  dismiss?: string;
  children: React.ReactNode;
}>) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  // For a tap outside: where it started, and whether anything has been typed or
  // chosen since the sheet opened, which it must not throw away.
  const pressedOutside = useRef(false);
  const changed = useRef(false);

  useEffect(() => {
    const sheet = dialog.current!;
    if (open) changed.current = false;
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
      onInput={() => {
        changed.current = true;
      }}
      onPointerDown={(event) => {
        pressedOutside.current = isOutside(event);
      }}
      onClick={(event) => {
        // The second tap of a double tap may be on what the first one opened.
        if (!dismiss || locked || changed.current || event.detail > 1) return;
        if (pressedOutside.current && isOutside(event)) event.currentTarget.close();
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
      {dismiss && (
        <button
          type="button"
          className={styles.dismiss}
          disabled={locked}
          onClick={() => dialog.current!.close()}
        >
          {dismiss}
        </button>
      )}
    </dialog>
  );
}
