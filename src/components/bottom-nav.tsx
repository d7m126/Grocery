"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { useMessages } from "@/i18n/client";

import { HouseholdIcon, InboxIcon, ListsIcon, ProfileIcon } from "./icons";
import styles from "./bottom-nav.module.css";

const tabs = [
  { href: "/", key: "lists", Icon: ListsIcon },
  { href: "/inbox", key: "inbox", Icon: InboxIcon },
  { href: "/household", key: "household", Icon: HouseholdIcon },
  { href: "/profile", key: "profile", Icon: ProfileIcon },
] as const;

export function BottomNav() {
  const pathname = usePathname();
  const messages = useMessages();

  // The layout is not rendered again on every navigation, so a session that
  // ran out could otherwise leave the tabs on the sign-in page.
  if (pathname === "/sign-in") return null;

  return (
    <nav className={styles.nav} aria-label={messages.mainNavigation}>
      <ul className={styles.tabs}>
        {tabs.map(({ href, key, Icon }) => (
          <li key={href}>
            <Link
              href={href}
              className={styles.tab}
              aria-current={pathname === href ? "page" : undefined}
            >
              <Icon />
              <span>{messages[key].title}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
