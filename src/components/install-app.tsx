"use client";

// "Add to home screen". The browser offers its install prompt only once, soon
// after loading, so it is kept above the pages.
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import rows from "@/app/contacts/page.module.css";
import own from "@/app/profile/page.module.css";
import styles from "@/app/sign-in/sign-in-form.module.css";
import { useMessages } from "@/i18n/client";
import { focusHeading } from "@/lib/focus";

// Not in TypeScript's list of events: only some browsers have it.
type PromptEvent = Event & { prompt: () => Promise<unknown> };

type EarlyWindow = Window & { installPrompt?: PromptEvent };

type Offer = { prompt?: PromptEvent; installed: boolean; used: () => void };

const Context = createContext<Offer>({ installed: false, used: () => {} });

export function InstallPrompt({ children }: Readonly<{ children: React.ReactNode }>) {
  const [prompt, setPrompt] = useState<PromptEvent>();
  const [installed, setInstalled] = useState(false);
  useEffect(() => {
    const offered = (event: Event) => {
      // Instead of the browser's own banner, there is the button in Profile.
      event.preventDefault();
      setPrompt(event as PromptEvent);
    };
    const done = () => setInstalled(true);
    window.addEventListener("beforeinstallprompt", offered);
    window.addEventListener("appinstalled", done);
    // Offered before this ran: caught by the script in the layout.
    const early = (window as EarlyWindow).installPrompt;
    if (early) offered(early);
    return () => {
      window.removeEventListener("beforeinstallprompt", offered);
      window.removeEventListener("appinstalled", done);
    };
  }, []);

  const used = () => {
    delete (window as EarlyWindow).installPrompt;
    setPrompt(undefined);
  };

  return <Context value={{ prompt, installed, used }}>{children}</Context>;
}

const standalone = "(display-mode: standalone)";

const watch = (change: () => void) => {
  const query = window.matchMedia(standalone);
  query.addEventListener("change", change);
  return () => query.removeEventListener("change", change);
};

// The second is for older iPhones.
const isStandalone = () =>
  window.matchMedia(standalone).matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

/** Hidden once the app is opened from the home screen. */
export function InstallApp() {
  const texts = useMessages().install;
  const { prompt, installed, used } = useContext(Context);
  const opened = useSyncExternalStore(watch, isStandalone, () => false);
  const heading = useRef<HTMLHeadingElement>(null);
  const clicked = useRef(false);
  // The card goes once the app is installed, perhaps with the focus in it.
  useEffect(() => {
    if (installed && clicked.current && document.activeElement === document.body) focusHeading();
  }, [installed]);
  if (opened || installed) return null;

  return (
    <section className={`${own.card} ${own.install}`}>
      <h2 ref={heading} tabIndex={-1}>
        {texts.title}
      </h2>
      <p>{texts.text}</p>
      {prompt ? (
        <div className={rows.actions}>
          <button
            type="button"
            className={styles.primary}
            onClick={() => {
              void prompt.prompt();
              // The button goes with its offer.
              clicked.current = true;
              heading.current?.focus();
              // It works only once.
              used();
            }}
          >
            {texts.button}
          </button>
        </div>
      ) : (
        <>
          <p className={styles.hint}>{texts.iphone}</p>
          <p className={styles.hint}>{texts.android}</p>
        </>
      )}
    </section>
  );
}
