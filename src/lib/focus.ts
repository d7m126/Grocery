/**
 * Whether an answer may move the focus: not if the user has moved on since
 * sending the form it belongs to.
 */
export const mayFocus = (sent: Element | null | undefined) => {
  const active = document.activeElement;
  return !active || active === document.body || Boolean(sent?.contains(active));
};

/** For when what has the focus is about to go away. */
export const focusHeading = () => {
  const heading = document.querySelector<HTMLElement>("main h1");
  heading?.setAttribute("tabindex", "-1");
  heading?.focus({ preventScroll: true });
};
