// Next calls this once when the server starts, not during `next build`.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NODE_ENV !== "production") return;
  const { checkSettings } = await import("@/lib/settings-check");
  checkSettings();
}
