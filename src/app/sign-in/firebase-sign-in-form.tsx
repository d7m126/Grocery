"use client";

import { unstable_rethrow } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { firebaseSignInAction } from "@/auth/actions";
import type { FirebaseWebConfig } from "@/auth/config";
import type { CountryOption } from "@/auth/countries";
import { toAsciiDigits } from "@/auth/digits";
import type { SignInState } from "@/auth/sign-in-state";
import { useLocale, useMessages } from "@/i18n/client";

import { clock, useCountdown, useHydrated } from "./sign-in-form";
import styles from "./sign-in-form.module.css";

// The Firebase SDK is downloaded only where this form is shown.
const loadFirebase = () => import("@/auth/firebase-browser");

// Firebase sets no wait between codes; this is as long as with our own codes.
const RESEND_SECONDS = 60;
// When a code takes this long to send, the user may give up.
const SLOW_MILLISECONDS = 8_000;

type View = {
  /** Changes with every answer, to restart the form. */
  id: number;
  step: "phone" | "code";
  /** As typed on the phone step, in E.164 form on the code step. */
  phone: string;
  /** Kept in the field when only our server has to be asked again. */
  code?: string;
  error?: SignInState["error"];
  /** Cancelled when an SMS may already be on its way: its code will not work. */
  cancelled?: boolean;
};

export function FirebaseSignInForm({
  config,
  countries,
  next,
  blocked,
  onPending,
}: Readonly<{
  config: FirebaseWebConfig;
  countries: CountryOption[];
  next: string;
  /** While the sign-in with Google is being finished. */
  blocked: boolean;
  onPending: (pending: boolean) => void;
}>) {
  const { signIn } = useMessages();
  const locale = useLocale();
  const hydrated = useHydrated();
  const [view, setView] = useState<View>({ id: 0, step: "phone", phone: "" });
  const [pending, setPending] = useState(false);
  const [sending, setSending] = useState(false);
  const [slow, setSlow] = useState(false);
  // How many codes were sent: each one restarts the countdown.
  const [sends, setSends] = useState(0);
  const wait = useCountdown(sends && RESEND_SECONDS, sends);

  const input = useRef<HTMLInputElement>(null);
  const recaptcha = useRef<HTMLDivElement>(null);
  // Set at once, unlike the state, so that a second tap does nothing.
  const busy = useRef(false);
  const abort = useRef<AbortController>(null);
  const shown = useRef(true);
  /** Checks the code; then the token that it gave, for our server. */
  const firebase = useRef<{ confirm?: (code: string) => Promise<string>; token?: string }>({});

  useEffect(() => {
    shown.current = true;
    // Early, so that the first tap does not wait for it. A failure shows then.
    loadFirebase().catch(() => {});
    return () => {
      shown.current = false;
      abort.current?.abort();
    };
  }, []);

  // After an answer, go back to the field to fill in.
  useEffect(() => {
    if (view.id) input.current?.focus();
  }, [view.id]);

  useEffect(() => {
    if (!sending) return;
    const timer = setTimeout(() => setSlow(true), SLOW_MILLISECONDS);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [sending]);

  const answer = (step: View["step"], phone: string, rest: Partial<View> = {}) =>
    setView(({ id }) => ({ id: id + 1, step, phone, ...rest }));

  async function once(work: () => Promise<void>) {
    if (busy.current || blocked) return;
    busy.current = true;
    setPending(true);
    onPending(true);
    try {
      await work();
    } finally {
      busy.current = false;
      setPending(false);
      onPending(false);
    }
  }

  /** `typed` is the field's text, or on the code step the number to send to again. */
  const send = (typed: string) =>
    once(async () => {
      const { step } = view;
      const controller = new AbortController();
      abort.current = controller;
      const { signal } = controller;
      const cancelled = new Promise<never>((_, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason)),
      );
      let requested = false;
      setSending(true);
      try {
        const { parseSaudiMobile, sendSmsCode, errorKey } = await Promise.race([
          loadFirebase(),
          cancelled,
        ]);
        const phone = parseSaudiMobile(typed);
        if (!phone) return answer("phone", typed, { error: "invalidPhone" });
        try {
          const confirm = await sendSmsCode(config, {
            phone,
            locale,
            container: recaptcha.current!,
            signal,
            onSending: () => (requested = true),
          });
          firebase.current = { confirm };
          setSends((count) => count + 1);
          answer("code", phone);
        } catch (error) {
          if (signal.aborted) return answer(step, typed, { cancelled: requested });
          answer(step, typed, { error: errorKey(error) });
        }
      } catch {
        // Cancelled while the SDK was on its way: nothing was asked for.
        if (signal.aborted) return answer(step, typed);
        // The SDK itself could not be downloaded.
        answer(step, typed, { error: navigator.onLine ? "unavailable" : "offline" });
      } finally {
        setSending(false);
      }
    });

  const verify = (typed: string) =>
    once(async () => {
      const { phone } = view;
      let { token } = firebase.current;
      if (!token) {
        const code = toAsciiDigits(typed).replace(/[\s\p{Cf}]/gu, "");
        if (!/^\d{6}$/.test(code)) return answer("code", phone, { error: "invalidCode" });
        try {
          token = await firebase.current.confirm!(code);
        } catch (error) {
          const key = await loadFirebase().then(
            ({ errorKey }) => errorKey(error),
            () => "unavailable" as const,
          );
          return answer("code", phone, { error: key });
        }
        firebase.current.token = token;
      }
      if (!shown.current) return;

      try {
        // Returns only if it fails; otherwise it goes to the next page.
        const { error } = await firebaseSignInAction(token, next);
        if (error === "unavailable") return answer("code", phone, { code: typed, error });
        firebase.current = {};
        answer("phone", phone, { error: error === "invalidToken" ? "startAgain" : error });
      } catch (thrown) {
        try {
          unstable_rethrow(thrown);
        } catch {
          // The redirect, which the router performs by itself. The buttons
          // stay off until the next page is shown.
          return new Promise<void>(() => {});
        }
        answer("code", phone, { code: typed, error: navigator.onLine ? "unavailable" : "offline" });
      }
    });

  const errorMessage = view.error && (
    <p id="sign-in-error" className={styles.error} role="alert">
      {signIn.errors[view.error]}
    </p>
  );
  const lateCode = view.cancelled && (
    <p id="sign-in-cancelled" className={styles.hint} role="status">
      {view.step === "phone" ? signIn.cancelled : signIn.resendCancelled}
    </p>
  );
  // Other failures are not mistakes in the field.
  const described = view.error
    ? {
        "aria-invalid": ["invalidPhone", "invalidCode", "wrongCode"].includes(view.error),
        "aria-describedby": "sign-in-error",
      }
    : { "aria-describedby": view.cancelled ? "sign-in-cancelled" : undefined };

  const cancel = slow && (
    <button type="button" className={styles.secondary} onClick={() => abort.current?.abort()}>
      {signIn.cancel}
    </button>
  );

  // In a new tab, so that the code step is not lost.
  const link = (href: string, text: string) => (
    <a href={href} target="_blank" rel="noreferrer">
      {text}
    </a>
  );
  const privacy = link("https://policies.google.com/privacy", signIn.recaptcha.privacy);
  const terms = link("https://policies.google.com/terms", signIn.recaptcha.terms);

  return (
    <div className={styles.step}>
      <div className={`${styles.step} ${styles.needsScript}`}>
        {view.step === "phone" ? (
          <form key={view.id} onSubmit={(event: FormEvent) => {
            event.preventDefault();
            send(input.current?.value ?? "");
          }} className={styles.form}>
            <label htmlFor="country">{signIn.country}</label>
            <select id="country" className={styles.field}>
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
              type="tel"
              dir="ltr"
              autoComplete="tel-national"
              className={styles.field}
              defaultValue={view.phone}
              required
              {...described}
            />
            {errorMessage}
            {lateCode}
            <button type="submit" className={styles.primary} disabled={!hydrated || pending || blocked}>
              {signIn.sendCode}
            </button>
            {cancel}
          </form>
        ) : (
          <>
            <p role="status">
              {signIn.codeSent} <bdi dir="ltr">{view.phone}</bdi>
            </p>
            <form key={view.id} onSubmit={(event: FormEvent) => {
            event.preventDefault();
            verify(input.current?.value ?? "");
          }} className={styles.form}>
              <label htmlFor="code">{signIn.code}</label>
              <input
                ref={input}
                id="code"
                type="text"
                dir="ltr"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={12}
                className={`${styles.field} ${styles.code}`}
                defaultValue={view.code}
                required
                {...described}
              />
              {errorMessage}
              {lateCode}
              <button type="submit" className={styles.primary} disabled={pending || blocked}>
                {signIn.verify}
              </button>
            </form>
            <div className={styles.form}>
              {wait > 0 && (
                <p id="resend-wait" className={styles.hint}>
                  {signIn.resendIn} <bdi dir="ltr">{clock(wait)}</bdi>
                </p>
              )}
              <button
                type="button"
                className={styles.secondary}
                onClick={() => send(view.phone)}
                disabled={pending || blocked || wait > 0}
                aria-describedby={wait > 0 ? "resend-wait" : undefined}
              >
                {signIn.resend}
              </button>
              {cancel}
              <button
                type="button"
                className={styles.secondary}
                disabled={pending}
                onClick={() => {
                  firebase.current = {};
                  answer("phone", view.phone);
                }}
              >
                {signIn.changeNumber}
              </button>
            </div>
          </>
        )}
        <p className={`${styles.hint} ${styles.terms}`}>
          {signIn.recaptcha.protected} <bdi>reCAPTCHA</bdi> {signIn.recaptcha.andThe}{" "}
          {/* The names go in another order in each language. */}
          {locale === "ar" ? (
            <>
              {privacy} {signIn.recaptcha.and}
              {terms} {signIn.recaptcha.apply} <bdi>Google</bdi>.
            </>
          ) : (
            <>
              <bdi>Google</bdi> {privacy} {signIn.recaptcha.and} {terms} {signIn.recaptcha.apply}
            </>
          )}
        </p>
      </div>
      <div ref={recaptcha} className={styles.recaptcha} />
    </div>
  );
}
