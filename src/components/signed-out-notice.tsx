"use client";

import { usePathname } from "next/navigation";

import form from "@/app/sign-in/sign-in-form.module.css";
import { useMessages } from "@/i18n/client";

import { usePendingAdds } from "./pending-adds";
import own from "./pending-adds.module.css";
import { usePendingMarks } from "./pending-marks";

/** On the sign-in page: that something waits, without saying what or whose. */
export function SignedOutNotice() {
  const { signIn } = useMessages();
  const adds = usePendingAdds();
  const marks = usePendingMarks();
  const unsaved = marks.waiting || adds.waiting;
  if (usePathname() !== "/sign-in" || !unsaved) return null;

  return (
    <div className={own.notice}>
      <p role="status" className={form.error}>
        {signIn.unsaved}
      </p>
    </div>
  );
}
