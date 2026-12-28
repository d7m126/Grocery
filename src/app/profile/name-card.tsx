"use client";

import { useCallback, useRef, useState } from "react";

import { NameForm } from "@/components/name-form";
import { Sheet } from "@/components/sheet";
import { useMessages } from "@/i18n/client";

import styles from "./page.module.css";

/** Who is signed in, and the sheet to change the name. */
export function NameCard({ name, phone }: Readonly<{ name: string; phone: string }>) {
  const messages = useMessages();
  const texts = messages.profile;
  const [open, setOpen] = useState(false);
  // A new form each time the sheet is opened.
  const [opening, setOpening] = useState(0);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const edit = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  const done = useCallback(() => {
    setOpen(false);
    setSaved(true);
  }, []);

  return (
    <>
      <div className={`${styles.row} ${styles.person}`}>
        <span className={styles.circle} aria-hidden="true">
          {Array.from(name)[0]?.toUpperCase()}
        </span>
        <span className={styles.texts}>
          <span className={styles.name}>
            <bdi>{name}</bdi>
          </span>
          <span className={styles.detail}>
            <bdi dir="ltr">{phone}</bdi>
          </span>
        </span>
        <button
          ref={edit}
          type="button"
          className={styles.edit}
          aria-haspopup="dialog"
          onClick={() => {
            setSaved(false);
            setOpening(opening + 1);
            setOpen(true);
          }}
        >
          {texts.edit}
        </button>
      </div>
      <p className={styles.saved} role="status">
        {saved && messages.name.saved}
      </p>
      <Sheet open={open} onClose={close} opener={edit} title={texts.editName} locked={saving}>
        <NameForm
          key={opening}
          name={name}
          onSaved={done}
          onCancel={close}
          onSaving={setSaving}
        />
      </Sheet>
    </>
  );
}
