// Decorative icons; the text next to them carries the meaning.
function Icon({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="24"
      height="24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

const path = (d: string) =>
  function PathIcon() {
    return (
      <Icon>
        <path d={d} />
      </Icon>
    );
  };

export const ListsIcon = path(
  "M7 3h10a1 1 0 011 1v16a1 1 0 01-1 1H7a1 1 0 01-1-1V4a1 1 0 011-1zM9 8h6M9 12h6M9 16h4",
);
export const PlusIcon = path("M12 5v14M5 12h14");
export const ProfileIcon = path("M12 12a4 4 0 100-8 4 4 0 000 8zM4 21c0-4.5 3.6-7 8-7s8 2.5 8 7");
export const ContactsIcon = path(
  "M9 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM3 20c0-4 2.7-6 6-6s6 2 6 6M16 4.5a3.5 3.5 0 010 6.5M17.5 14.5c2.3.7 3.5 2.5 3.5 5.5",
);
export const HouseholdIcon = path("M4 11l8-7 8 7v9H4zM10 20v-6h4v6");
export const CartIcon = path("M3 4h2l2.5 11h10l2-7.5H6.5M9 19.5h.01M16 19.5h.01");
export const InboxIcon = path("M4 13l2.5-8h11L20 13v6H4zM4 13h5l1 2h4l1-2h5");
export const HistoryIcon = path("M12 21a9 9 0 100-18 9 9 0 000 18zM12 7v5l3.5 2");
export const LanguageIcon = path(
  "M12 21a9 9 0 100-18 9 9 0 000 18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18",
);
export const InstallIcon = path(
  "M8 2.5h8a1 1 0 011 1v17a1 1 0 01-1 1H8a1 1 0 01-1-1v-17a1 1 0 011-1zM12 8v6M9.5 11.5L12 14l2.5-2.5",
);
export const CheckIcon = path("M5 12.5l4.5 4.5L19 7.5");
export const CrossIcon = path("M6 6l12 12M18 6L6 18");
/** These two point the way of the English text; mirrored for Arabic. */
export const BackIcon = path("M19 12H5M11 6l-6 6 6 6");
export const ChevronIcon = path("M9 6l6 6-6 6");
export const SendIcon = path("M21 3L10 14M21 3l-7 18-4-7-7-4z");
export const PencilIcon = path("M4 20l1-4L16 5l3 3L8 19z");
export const TrashIcon = path("M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13");

export function MoreIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="24"
      height="24"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="12" cy="5" r="2" />
      <circle cx="12" cy="12" r="2" />
      <circle cx="12" cy="19" r="2" />
    </svg>
  );
}
