import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { firebaseWebConfig, signInMode, smsSignIn } from "@/auth/config";
import { countryOptions } from "@/auth/countries";
import { defaultCountry } from "@/auth/phone";
import { safeReturnPath } from "@/auth/return-path";
import { getCurrentUser } from "@/auth/session";
import { getLocale, getMessages } from "@/i18n/server";

import { FirebaseSignIn } from "./firebase-sign-in";
import { SignInForm } from "./sign-in-form";
import styles from "./sign-in-form.module.css";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getMessages()).signIn.title };
}

export default async function SignInPage({
  searchParams,
}: Readonly<{ searchParams: Promise<{ next?: string | string[] }> }>) {
  const next = safeReturnPath((await searchParams).next);
  if (await getCurrentUser()) redirect(next);

  const { signIn } = await getMessages();
  const countries = countryOptions(await getLocale());

  let form;
  if (signInMode() === "firebase") {
    const config = firebaseWebConfig();
    form = config ? (
      <FirebaseSignIn
        config={config}
        // Only Saudi numbers can sign in with Firebase, and only while SMS is on.
        countries={smsSignIn() ? countries.filter(({ code }) => code === defaultCountry) : null}
        next={next}
      />
    ) : (
      <p role="alert" className={styles.error}>
        {signIn.errors.unavailable}
      </p>
    );
  } else {
    form = <SignInForm countries={countries} defaultCountry={defaultCountry} next={next} />;
  }

  return (
    <>
      <h1>{signIn.title}</h1>
      {form}
    </>
  );
}
