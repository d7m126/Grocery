"use client";

import { useEffect, useRef } from "react";

import rows from "@/app/contacts/page.module.css";
import { mayFocus } from "@/lib/focus";

/** What happened, on the page that the action led to. */
export function Notice({ children }: Readonly<{ children: React.ReactNode }>) {
  const message = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (mayFocus(null)) message.current?.focus();
  }, [children]);

  return (
    <p ref={message} tabIndex={-1} role="status" className={rows.done}>
      {children}
    </p>
  );
}
