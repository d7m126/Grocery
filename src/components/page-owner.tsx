import { cache } from "react";

import { OwnerCheck } from "./owner-check";

// When the server made the page, once for each request.
const madeAt = cache(() => Date.now());

/**
 * On every page that calls requireUser, also when it shows "not found": tells the
 * stores who the page was checked for. Only then are that user's unsaved changes
 * shown, and someone else's are forgotten.
 */
export async function PageOwner({ userId }: Readonly<{ userId: string }>) {
  return <OwnerCheck userId={userId} at={madeAt()} />;
}
