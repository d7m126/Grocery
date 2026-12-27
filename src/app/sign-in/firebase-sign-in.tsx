"use client";

import { unstable_rethrow } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { firebaseSignInAction } from "@/auth/actions";
import type { FirebaseWebConfig } from "@/auth/config";
import type { CountryOption } from "@/auth/countries";
import type { SignInState } from "@/auth/sign-in-state";
import { useLocale, useMessages } from "@/i18n/client";
import type { Locale } from "@/i18n/locales";

import { FirebaseSignInForm } from "./firebase-sign-in-form";
import styles from "./sign-in-form.module.css";

const loadFirebase = () => import("@/auth/firebase-browser");

/** Sign-in in Firebase mode: with Google and, where SMS is on, by phone. */
export function FirebaseSignIn({
  config,
  countries,
  next,
}: Readonly<{
  config: FirebaseWebConfig;
  /** Null when signing in by SMS is off. */
  countries: CountryOption[] | null;
  next: string;
}>) {
  const { signIn } = useMessages();
  // Both use one Firebase sign-in, so each waits while the other is at work.
  const [googleBusy, setGoogleBusy] = useState(false);
  const [phoneBusy, setPhoneBusy] = useState(false);

  return (
    <div className={styles.step}>
      <noscript>
        <p className={styles.error}>{signIn.needsJavaScript}</p>
      </noscript>
      <div className={`${styles.step} ${styles.needsScript}`}>
        <GoogleSignIn config={config} next={next} blocked={phoneBusy} onBusy={setGoogleBusy} />
        {countries && (
          <>
            <p className={`${styles.hint} ${styles.or}`}>{signIn.or}</p>
            <FirebaseSignInForm
              config={config}
              countries={countries}
              next={next}
              blocked={googleBusy}
              onPending={setPhoneBusy}
            />
          </>
        )}
      </div>
    </div>
  );
}

function GoogleSignIn({
  config,
  next,
  blocked,
  onBusy,
}: Readonly<{
  config: FirebaseWebConfig;
  next: string;
  blocked: boolean;
  /** While our server is asked to sign in. */
  onBusy: (busy: boolean) => void;
}>) {
  const { signIn, error: errorTexts } = useMessages();
  const locale = useLocale();
  /**
   * Opens the Google window; undefined until Firebase is ready. Safari may still
   * block the first tap if what the window needs could not be loaded.
   */
  const [google, setGoogle] = useState<(locale: Locale) => Promise<string>>();
  const [error, setError] = useState<SignInState["error"]>();
  // Only loading the page again helps then.
  const [broken, setBroken] = useState(false);
  const [finishing, setFinishing] = useState(false);
  // Set at once, unlike the state, so that a second tap does nothing.
  const busy = useRef(false);
  /** Numbers the tries: the answer of an earlier one is ignored. */
  const tries = useRef(0);
  const shown = useRef(true);

  useEffect(() => {
    shown.current = true;
    loadFirebase()
      .then(({ prepareGoogle }) => prepareGoogle(config))
      .then(
        (ready) => setGoogle(() => ready),
        () => {
          setError(navigator.onLine ? "unavailable" : "offline");
          setBroken(true);
        },
      );
    return () => {
      shown.current = false;
    };
  }, [config]);

  // A try by phone replaces one with Google, and its message. So the form's own
  // message is also the only one if the SDK cannot be loaded.
  if (blocked && error) setError(undefined);
  useEffect(() => {
    if (blocked) tries.current++;
  }, [blocked]);

  async function start() {
    if (busy.current || !google) return;
    const attempt = ++tries.current;
    const outdated = () => !shown.current || attempt !== tries.current;
    setError(undefined);
    if (!navigator.onLine) return setError("offline");

    let token: string;
    try {
      // Nothing may be awaited before this, or Safari blocks the window.
      token = await google(locale);
    } catch (thrown) {
      const { googleErrorKey } = await loadFirebase();
      const key = googleErrorKey(thrown);
      if (outdated()) return;
      setError(key);
      // The SDK remembers some network failures until the page is loaded again.
      if (key === "offline") setBroken(true);
      return;
    }
    if (outdated()) return;

    const working = (value: boolean) => {
      busy.current = value;
      setFinishing(value);
      onBusy(value);
    };
    working(true);
    try {
      // Returns only if it fails; otherwise it goes to the next page.
      const failed = await firebaseSignInAction(token, next);
      setError(failed.error === "invalidToken" ? "tryAgain" : failed.error);
    } catch (thrown) {
      try {
        unstable_rethrow(thrown);
      } catch {
        // The redirect, which the router performs by itself. The buttons stay
        // off until the next page is shown.
        return;
      }
      setError(navigator.onLine ? "unavailable" : "offline");
    }
    working(false);
  }

  return (
    <div className={styles.form}>
      <button
        type="button"
        className={styles.secondary}
        onClick={start}
        disabled={!google || finishing || blocked}
      >
        {google || broken ? signIn.google : signIn.loading}
      </button>
      {error && (
        <p className={styles.error} role="alert">
          {signIn.errors[error]}
        </p>
      )}
      {broken && (
        <button
          type="button"
          className={styles.secondary}
          // Without a connection the browser could not show the page again.
          onClick={() => navigator.onLine && window.location.reload()}
        >
          {errorTexts.retry}
        </button>
      )}
    </div>
  );
}
