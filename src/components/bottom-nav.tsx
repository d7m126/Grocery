"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { useLocale, useMessages } from "@/i18n/client";
import { formatCount, formatNumber } from "@/lists/format";

import { useCounts } from "./badges";
import { ListsIcon, PlusIcon, ProfileIcon } from "./icons";
import styles from "./bottom-nav.module.css";

export function BottomNav() {
  const pathname = usePathname();
  const messages = useMessages();
  const locale = useLocale();
  const counts = useCounts();

  // The layout is not rendered again on every navigation, so a session that
  // ran out could otherwise leave the tabs on the sign-in page.
  // Nor before the user has a name.
  if (pathname === "/sign-in" || pathname === "/welcome") return null;

  const tabs = [
    {
      href: "/",
      title: messages.lists.title,
      Icon: ListsIcon,
      // A list is a page inside Lists, also a received, sent or household one.
      inside: /^\/(lists\/(?!new$)|inbox\/list\/|sent\/|household\/lists\/)/,
      counted: ["inbox"],
    },
    {
      href: "/lists/new",
      title: messages.lists.newList,
      Icon: PlusIcon,
      inside: null,
      counted: [],
    },
    {
      href: "/profile",
      title: messages.profile.title,
      Icon: ProfileIcon,
      inside: /^\/(contacts|household|inbox|sent)$/,
      counted: ["profile", "household"],
    },
  ] as const;

  return (
    <nav className={styles.nav} aria-label={messages.mainNavigation}>
      <ul className={styles.tabs}>
        {tabs.map(({ href, title, Icon, inside, counted }) => {
          const count = counted.reduce((sum, key) => sum + counts[key], 0);
          return (
            <li key={href}>
              <Link
                href={href}
                className={styles.tab}
                aria-current={
                  pathname === href ? "page" : inside?.test(pathname) ? "true" : undefined
                }
                // The counts are part of the tab's name.
                aria-label={
                  count
                    ? [
                        title,
                        ...counted
                          .filter((key) => counts[key])
                          .map((key) => formatCount(locale, counts[key], messages.badges[key])),
                      ].join(locale === "ar" ? "، " : ", ")
                    : undefined
                }
              >
                <span className={href === "/lists/new" ? styles.raised : styles.icon}>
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
                <span>{title}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
