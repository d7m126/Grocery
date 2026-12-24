// The English texts. This file also defines the keys that every other
// language must have.
export const en = {
  // The name of this language, shown on the language switch.
  languageName: "English",
  appName: "Grocery",
  description: "Send grocery lists to your contacts.",
  mainNavigation: "Main",
  lists: {
    title: "Lists",
    emptyTitle: "No lists yet",
    emptyText: "Your grocery lists will show up here.",
  },
  inbox: {
    title: "Inbox",
    emptyTitle: "Your inbox is empty",
    emptyText: "Lists that people send you will show up here.",
  },
  household: {
    title: "Household",
    emptyTitle: "No household yet",
    emptyText: "Lists you share with your home will show up here.",
  },
  profile: {
    title: "Profile",
    emptyTitle: "Nothing here yet",
    emptyText: "Your details will show up here.",
  },
  notFound: {
    title: "Page not found",
    text: "We could not find the page you asked for.",
    home: "Go to your lists",
  },
  error: {
    title: "Something went wrong",
    text: "Please try again in a moment.",
    retry: "Try again",
  },
};

export type Messages = typeof en;
