import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { countryOptions } from "@/auth/countries";
import { defaultCountry } from "@/auth/phone";
import { safeReturnPath } from "@/auth/return-path";
import { getCurrentUser } from "@/auth/session";
import { getLocale, getMessages } from "@/i18n/server";

import { SignInForm } from "./sign-in-form";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getMessages()).signIn.title };
}

export default async function SignInPage({
  searchParams,
}: Readonly<{ searchParams: Promise<{ next?: string | string[] }> }>) {
  if (await getCurrentUser()) redirect("/");

  const { signIn } = await getMessages();
  const { next } = await searchParams;

  return (
    <>
      <h1>{signIn.title}</h1>
      <SignInForm
        countries={countryOptions(await getLocale())}
        defaultCountry={defaultCountry}
        next={safeReturnPath(next)}
      />
    </>
  );
}
