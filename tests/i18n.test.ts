import { describe, expect, it } from "vitest";

import { defaultLocale, direction, isLocale, pickLocale } from "@/i18n/locales";
import { messages, type Messages } from "@/i18n/messages";
import { formatCount } from "@/lists/format";

describe("pickLocale", () => {
  it.each<[string | undefined, string | null, string]>([
    // A valid saved choice beats the browser.
    ["en", "ar", "en"],
    ["ar", "en-US,en;q=0.9", "ar"],
    // No cookie: the browser decides.
    [undefined, "en", "en"],
    [undefined, "en-GB,en;q=0.9", "en"],
    [undefined, "AR-SA", "ar"],
    [undefined, "fr-FR,fr;q=0.9,en;q=0.8,ar;q=0.7", "en"],
    [undefined, "en;q=0.5,ar;q=0.9", "ar"],
    [undefined, "en;q=0.5, ar", "ar"],
    [undefined, "ar;q=0,en;q=0.1", "en"],
    // Nothing usable: Arabic.
    [undefined, null, "ar"],
    [undefined, "", "ar"],
    [undefined, "fr-FR,de;q=0.8", "ar"],
    [undefined, "*", "ar"],
    [undefined, "en;q=0", "ar"],
    [undefined, "en;q=abc", "ar"],
    [undefined, ",;;q=", "ar"],
    // Invalid cookies are ignored.
    ["fr", "en", "en"],
    ["", "en", "en"],
    ["EN", "ar", "ar"],
    ["constructor", null, "ar"],
  ])("cookie %j, Accept-Language %j gives %s", (cookie, header, expected) => {
    expect(pickLocale(cookie, header)).toBe(expected);
  });

  it("falls back to Arabic", () => {
    expect(defaultLocale).toBe("ar");
  });

  it("accepts only the two languages", () => {
    expect(["en", "ar"].every(isLocale)).toBe(true);
    expect([null, undefined, 1, "fr", "en-US"].some(isLocale)).toBe(false);
  });

  it("knows the direction of each language", () => {
    expect(direction("en")).toBe("ltr");
    expect(direction("ar")).toBe("rtl");
  });
});

/** Every text of a dictionary as ["lists.title", "Lists"]. */
function flatten(value: object, prefix = ""): [string, string][] {
  return Object.entries(value).flatMap(([key, child]) =>
    typeof child === "string"
      ? [[prefix + key, child] as [string, string]]
      : flatten(child as object, `${prefix}${key}.`),
  );
}

describe("dictionaries", () => {
  const en = flatten(messages.en);
  const ar = flatten(messages.ar);

  it("have the same keys", () => {
    expect(ar.map(([key]) => key).sort()).toEqual(en.map(([key]) => key).sort());
  });

  it("have no empty texts", () => {
    expect([...en, ...ar].filter(([, text]) => !text.trim())).toEqual([]);
  });

  it("are written in their own script", () => {
    expect(en.filter(([, text]) => /\p{Script=Arabic}/u.test(text))).toEqual([]);
    expect(ar.filter(([, text]) => /\p{Script=Latin}/u.test(text))).toEqual([]);
    expect(ar.filter(([, text]) => !/\p{Script=Arabic}/u.test(text))).toEqual([]);
  });

  // Checked by `npm run typecheck`: each @ts-expect-error fails the check if a
  // dictionary with a missing key were accepted.
  it("cannot leave out a key without a type error", () => {
    const { appName, ...withoutAppName } = messages.ar;
    // @ts-expect-error appName is missing
    const topLevel: Messages = withoutAppName;
    // @ts-expect-error lists.emptyText is missing
    const nested: Messages = { ...messages.ar, lists: { title: "", emptyTitle: "" } };

    expect([appName, topLevel, nested]).toHaveLength(3);
  });
});

describe("the subtitles on Profile", () => {
  it.each<["en" | "ar", number, string, string]>([
    ["en", 0, "No people", "No new requests"],
    ["en", 1, "1 person", "1 new request"],
    ["en", 2, "2 people", "2 new requests"],
    ["en", 11, "11 people", "11 new requests"],
    ["ar", 0, "لا أحد", "لا طلبات جديدة"],
    ["ar", 1, "شخص واحد", "طلب جديد"],
    ["ar", 2, "شخصان", "طلبان جديدان"],
    ["ar", 3, "٣ أشخاص", "٣ طلبات جديدة"],
    ["ar", 11, "١١ شخصًا", "١١ طلبًا جديدًا"],
    ["ar", 100, "١٠٠ شخص", "١٠٠ طلب جديد"],
  ])("count in %s: %i", (locale, count, people, requests) => {
    const { profile } = messages[locale];
    expect(formatCount(locale, count, profile.people)).toBe(people);
    expect(formatCount(locale, count, profile.newRequests)).toBe(requests);
  });
});
