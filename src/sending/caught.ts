import { unstable_isUnrecognizedActionError, unstable_rethrow } from "next/navigation";

/**
 * A server action for useActionState that answers a call which fails in the
 * browser (offline, or the answer is lost) instead of throwing, which would
 * replace the form with the error page.
 */
export function caught<State>(
  action: (previous: State, formData: FormData) => Promise<State>,
  failed: (formData: FormData, error: "unavailable" | "reload") => State,
) {
  // The server renders the action itself, so the form works without JavaScript.
  if (typeof window === "undefined") return action;
  return async (previous: State, formData: FormData) => {
    try {
      return await action(previous, formData);
    } catch (thrown) {
      // Redirects, such as to the sent lists or to sign in.
      unstable_rethrow(thrown);
      // A page from before a deployment calls an action that is gone, so trying
      // again cannot work.
      const reload = unstable_isUnrecognizedActionError(thrown);
      return failed(formData, reload ? "reload" : "unavailable");
    }
  };
}
