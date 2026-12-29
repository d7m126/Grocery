import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { firebaseWebConfig, signInMode } from "@/auth/config";
import { countryOptions } from "@/auth/countries";
import { defaultCountry } from "@/auth/phone";
import { safeReturnPath } from "@/auth/return-path";
import { getCurrentUser } from "@/auth/session";
import { getLocale, getMessages } from "@/i18n/server";

import { FirebaseSignInForm } from "./firebase-sign-in-form";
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

  const mode = signInMode();
  // Only Saudi numbers can sign in with Firebase or without a code.
  const saudiOnly = countries.filter(({ code }) => code === defaultCountry);

  let form;
  if (mode === "firebase") {
    const config = firebaseWebConfig();
    form = config ? (
      <FirebaseSignInForm
        config={config}
        countries={saudiOnly}
        next={next}
      />
    ) : (
      <p role="alert" className={styles.error}>
        {signIn.errors.unavailable}
      </p>
    );
  } else if (mode === "open") {
    form = <SignInForm open countries={saudiOnly} defaultCountry={defaultCountry} next={next} />;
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
