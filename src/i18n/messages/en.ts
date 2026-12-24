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
    phone: "Your phone number",
    signOut: "Sign out",
  },
  signIn: {
    title: "Sign in",
    country: "Country code",
    phone: "Mobile number",
    sendCode: "Send code",
    codeSent: "We sent a 6-digit code to",
    enterCode: "Enter the 6-digit code for",
    code: "Code",
    verify: "Sign in",
    resend: "Send a new code",
    resendIn: "You can ask for a new code in",
    changeNumber: "Change number",
    errors: {
      invalidPhone: "Enter a valid mobile number.",
      invalidCode: "The code is 6 digits.",
      wrongCode: "That code is not right. Check it and try again.",
      expired: "That code is no longer valid. Ask for a new one.",
      tooManyAttempts: "Too many wrong tries. Ask for a new code.",
      tooManyGuesses: "Too many wrong tries for this number. Try again tomorrow.",
      cooldown: "Please wait a moment before asking for another code.",
      tooManyCodes: "Too many codes were requested. Try again later.",
      sendFailed: "We could not send the code. Please try again.",
      smsUnavailable: "We cannot send codes right now. Please try again later.",
      unavailable: "Sign-in is not working right now. Please try again later.",
    },
  },
  sms: {
    code: "Your Grocery code is",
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
