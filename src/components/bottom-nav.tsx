"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { useLocale, useMessages } from "@/i18n/client";
import { formatCount, formatNumber } from "@/lists/format";

import { useCounts } from "./badges";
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
  const locale = useLocale();
  const counts = useCounts();

  // The layout is not rendered again on every navigation, so a session that
  // ran out could otherwise leave the tabs on the sign-in page.
  // Nor before the user has a name.
  if (pathname === "/sign-in" || pathname === "/welcome") return null;

  return (
    <nav className={styles.nav} aria-label={messages.mainNavigation}>
      <ul className={styles.tabs}>
        {tabs.map(({ href, key, Icon }) => {
          const count = key === "lists" ? 0 : counts[key];
          return (
            <li key={href}>
              <Link
                href={href}
                className={styles.tab}
                // A list is a page inside Lists, a received or sent list one inside
                // Inbox, Contacts one inside Profile, and a household list one inside
                // Household.
                aria-current={
                  pathname === href
                    ? "page"
                    : (href === "/" && pathname.startsWith("/lists/")) ||
                        (href === "/inbox" && /^\/(inbox\/list|sent)(\/|$)/.test(pathname)) ||
                        (href === "/profile" && pathname === "/contacts") ||
                        (href === "/household" && pathname.startsWith("/household/"))
                      ? "true"
                      : undefined
                }
                // The count is part of the tab's name.
                aria-label={
                  count && key !== "lists"
                    ? `${messages[key].title}${locale === "ar" ? "،" : ","} ${formatCount(locale, count, messages.badges[key])}`
                    : undefined
                }
              >
                <span className={styles.icon}>
                  <Icon />
                  {count > 0 && (
                    <span className={styles.badge} aria-hidden="true">
                      <bdi dir="ltr">
                        {formatNumber(locale, Math.min(count, 9))}
                        {count > 9 && "+"}
                      </bdi>
                    </span>
                  )}
                </span>
                <span>{messages[key].title}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
