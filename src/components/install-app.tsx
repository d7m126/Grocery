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

import own from "@/app/profile/page.module.css";
import styles from "@/app/sign-in/sign-in-form.module.css";
import { useMessages } from "@/i18n/client";
import { focusHeading } from "@/lib/focus";

import big from "./buttons.module.css";
import { ChevronIcon, InstallIcon } from "./icons";
import { Sheet } from "./sheet";
import sheet from "./sheet.module.css";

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

/** The row in Profile. Hidden once the app is opened from the home screen. */
export function InstallApp() {
  const messages = useMessages();
  const texts = messages.install;
  const { prompt, installed, used } = useContext(Context);
  const opened = useSyncExternalStore(watch, isStandalone, () => false);
  const [open, setOpen] = useState(false);
  const row = useRef<HTMLButtonElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const clicked = useRef(false);
  // All of it goes once the app is installed, perhaps with the focus in it.
  useEffect(() => {
    if (installed && clicked.current && document.activeElement === document.body) focusHeading();
  }, [installed]);
  if (opened || installed) return null;

  return (
    <section className={own.install}>
      <button
        ref={row}
        type="button"
        className={own.row}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <span className={own.circle}>
          <InstallIcon />
        </span>
        <span className={own.texts}>
          <span className={own.name}>{texts.title}</span>
          <span className={own.detail}>{texts.rowText}</span>
        </span>
        <span className={own.chevron}>
          <ChevronIcon />
        </span>
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} opener={row} title={texts.title}>
        <div ref={content} tabIndex={-1} className={own.instructions}>
          {prompt ? (
            <p className={sheet.text}>{texts.text}</p>
          ) : (
            <>
              <p className={sheet.text}>
                <b>{texts.iphoneName}</b> {texts.iphone}
              </p>
              <p className={sheet.text}>
                <b>{texts.androidName}</b> {texts.android}
              </p>
            </>
          )}
        </div>
        <div className={`${sheet.actions} ${own.scripted}`}>
          {prompt ? (
            <>
              <button
                type="button"
                className={`${styles.primary} ${big.big}`}
                onClick={() => {
                  void prompt.prompt();
                  // The button goes with its offer.
                  clicked.current = true;
                  content.current?.focus();
                  // It works only once.
                  used();
                }}
              >
                {texts.button}
              </button>
              <button
                type="button"
                className={`${big.big} ${big.cancel}`}
                onClick={() => setOpen(false)}
              >
                {messages.cancel}
              </button>
            </>
          ) : (
            <button
              type="button"
              className={`${styles.primary} ${big.big}`}
              onClick={() => setOpen(false)}
            >
              {messages.ok}
            </button>
          )}
        </div>
      </Sheet>
    </section>
  );
}
