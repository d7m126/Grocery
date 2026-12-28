"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";

import rows from "@/app/contacts/page.module.css";
import own from "@/app/profile/page.module.css";
import styles from "@/app/sign-in/sign-in-form.module.css";
import { signOut } from "@/auth/actions";
import { useMessages } from "@/i18n/client";

import { usePendingAdds } from "./pending-adds";
import { usePendingMarks } from "./pending-marks";

const GIVE_UP_MS = 15_000;

/** A form, so that it also works before (or without) JavaScript. */
export function SignOut() {
  const texts = useMessages().profile;
  const adds = usePendingAdds();
  const marks = usePendingMarks();
  const unsaved = marks.unsaved || adds.pending > 0 || adds.failed.length > 0;
  const [step, setStep] = useState<"idle" | "asking" | "leaving" | "failed">("idle");
  const question = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (step === "asking") question.current?.focus();
  }, [step]);
  const button = useRef<HTMLButtonElement>(null);
  /** The question and its buttons are about to go: back to the button. */
  const answered = () => button.current?.focus();

  const leave = async () => {
    setStep("leaving");
    // Not AbortSignal.timeout, which older Safari does not have.
    const controller = new AbortController();
    const giveUp = window.setTimeout(() => controller.abort(), GIVE_UP_MS);
    let done = false;
    try {
      const response = await fetch("/api/sign-out", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
        signal: controller.signal,
      });
      done = response.ok;
    } catch {
      // Offline, or the answer was lost.
    }
    window.clearTimeout(giveUp);
    if (!done) return setStep("failed");
    // Now, so that leaving does not ask about what is being given up.
    flushSync(() => {
      adds.forget();
      marks.forget();
    });
    // The whole page: it also drops what still waits to be sent.
    window.location.replace("/sign-in");
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (step === "leaving") return;
    if (unsaved) setStep("asking");
    else void leave();
  };

  return (
    <form action={signOut} onSubmit={submit}>
      {/* Not disabled, which would lose the focus. */}
      <button
        ref={button}
        type="submit"
        className={`${own.signOut} ${own.signOutRow}`}
        aria-disabled={step === "leaving" || undefined}
      >
        {texts.signOut}
      </button>
      {step === "asking" && (
        <div ref={question} tabIndex={-1} role="alert" className={rows.question}>
          <p>{texts.unsaved}</p>
          <div className={rows.actions}>
            <button
              type="button"
              className={`${styles.secondary} ${rows.danger}`}
              onClick={() => {
                answered();
                void leave();
              }}
            >
              {texts.signOutAnyway}
            </button>
            <button
              type="button"
              className={styles.secondary}
              onClick={() => {
                answered();
                setStep("idle");
              }}
            >
              {texts.staySignedIn}
            </button>
          </div>
        </div>
      )}
      {step === "failed" && (
        <p role="alert" className={styles.error}>
          {texts.signOutFailed}
        </p>
      )}
    </form>
  );
}
