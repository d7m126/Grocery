"use client";

import { useActionState, useEffect, useRef, useState, useSyncExternalStore } from "react";

import { openSignInAction, signInAction } from "@/auth/actions";
import type { CountryOption } from "@/auth/countries";
import type { SignInState } from "@/auth/sign-in-state";
import { useMessages } from "@/i18n/client";

import styles from "./sign-in-form.module.css";

const noSubscription = () => () => {};

/** False on the server and until the page works with JavaScript. */
export function useHydrated() {
  return useSyncExternalStore(noSubscription, () => true, () => false);
}

export function useCountdown(seconds: number, restartKey: number) {
  const [left, setLeft] = useState({ key: restartKey, seconds });

  useEffect(() => {
    const end = Date.now() + seconds * 1000;
    const timer = setInterval(() => {
      const remaining = Math.max(0, Math.ceil((end - Date.now()) / 1000));
      setLeft({ key: restartKey, seconds: remaining });
      if (remaining === 0) clearInterval(timer);
    }, 250);
    return () => clearInterval(timer);
  }, [seconds, restartKey]);

  // Before the first tick of a new countdown, the old value is out of date.
  return left.key === restartKey ? left.seconds : seconds;
}

export const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

export function SignInForm({
  countries,
  defaultCountry,
  next,
  open = false,
}: Readonly<{
  countries: CountryOption[];
  defaultCountry: string;
  next: string;
  /** SIGN_IN_MODE=open: the number alone signs in, and there is no code step. */
  open?: boolean;
}>) {
  const { signIn } = useMessages();
  const [state, action, pending] = useActionState(open ? openSignInAction : signInAction, {
    id: 0,
    step: "phone",
    country: defaultCountry,
    phone: "",
    waitSeconds: 0,
  } satisfies SignInState);
  const input = useRef<HTMLInputElement>(null);
  const hydrated = useHydrated();
  const wait = useCountdown(state.waitSeconds, state.id);

  // After an answer, go back to the field to fill in.
  useEffect(() => {
    if (state.id) input.current?.focus();
  }, [state.id]);

  // The "please wait" message is over when the wait is.
  const error = state.error === "cooldown" && wait === 0 ? undefined : state.error;
  const errorMessage = error && (
    <p id="sign-in-error" className={styles.error} role="alert">
      {signIn.errors[error]}
    </p>
  );
  // Limits and send failures are not mistakes in the field.
  const invalid = error
    ? {
        "aria-invalid": ["invalidPhone", "invalidCode", "wrongCode"].includes(error),
        "aria-describedby": "sign-in-error",
      }
    : {};

  const hidden = (intent: string) => (
    <>
      <input type="hidden" name="intent" value={intent} />
      <input type="hidden" name="step" value={state.step} />
      <input type="hidden" name="next" value={next} />
    </>
  );

  if (state.step === "phone") {
    return (
      // A new key per answer: React empties a form after its action.
      <form key={state.id} action={action} className={styles.form}>
        {hidden("send")}
        {open && <p className={styles.notice}>{signIn.openNotice}</p>}
        <label htmlFor="country">{signIn.country}</label>
        <select id="country" name="country" className={styles.field} defaultValue={state.country}>
          {countries.map(({ code, label }) => (
            <option key={code} value={code}>
              {label}
            </option>
          ))}
        </select>
        <label htmlFor="phone">{signIn.phone}</label>
        <input
          ref={input}
          id="phone"
          name="phone"
          type="tel"
          dir="ltr"
          autoComplete="tel-national"
          className={styles.field}
          defaultValue={state.phone}
          required
          {...invalid}
        />
        {errorMessage}
        {wait > 0 && (
          <p className={styles.hint}>
            {signIn.resendIn} <bdi dir="ltr">{clock(wait)}</bdi>
          </p>
        )}
        <button type="submit" className={styles.primary} disabled={pending}>
          {open ? signIn.title : signIn.sendCode}
        </button>
      </form>
    );
  }

  const phoneFields = (
    <>
      <input type="hidden" name="phone" value={state.phone} />
      <input type="hidden" name="country" value={state.country} />
    </>
  );

  return (
    <div className={styles.step}>
      <p role="status">
        {state.sent ? signIn.codeSent : signIn.enterCode}{" "}
        <bdi dir="ltr">{state.phone}</bdi>
      </p>
      <form key={state.id} action={action} className={styles.form}>
        {hidden("verify")}
        {phoneFields}
        <label htmlFor="code">{signIn.code}</label>
        <input
          ref={input}
          id="code"
          name="code"
          type="text"
          dir="ltr"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={12}
          className={`${styles.field} ${styles.code}`}
          required
          {...invalid}
        />
        {errorMessage}
        <button type="submit" className={styles.primary} disabled={pending}>
          {signIn.verify}
        </button>
      </form>
      <form action={action} className={styles.form}>
        {hidden("send")}
        {phoneFields}
        {wait > 0 && (
          <p id="resend-wait" className={styles.hint}>
            {signIn.resendIn} <bdi dir="ltr">{clock(wait)}</bdi>
          </p>
        )}
        <button
          type="submit"
          className={styles.secondary}
          // Without JavaScript the countdown cannot end; the server still checks.
          disabled={pending || (hydrated && wait > 0)}
          aria-describedby={wait > 0 ? "resend-wait" : undefined}
        >
          {signIn.resend}
        </button>
      </form>
      <form action={action} className={styles.form}>
        {hidden("change")}
        {phoneFields}
        <button type="submit" className={styles.secondary} disabled={pending}>
          {signIn.changeNumber}
        </button>
      </form>
    </div>
  );
}
