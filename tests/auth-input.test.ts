import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { clientIp } from "@/auth/client-ip";
import { trustedProxyHops } from "@/auth/config";
import { countryOptions } from "@/auth/countries";
import { toAsciiDigits } from "@/auth/digits";
import { parseMobile, toCountry } from "@/auth/phone";
import { safeReturnPath, signInPath } from "@/auth/return-path";
import { sessionCookieOptions } from "@/auth/session-cookie";
import { config, proxy } from "@/proxy";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("phone numbers", () => {
  it.each([
    "0512345678",
    "512345678",
    "+966512345678",
    "  05 1234 5678 ",
    "+966 51 234 5678",
    "٠٥١٢٣٤٥٦٧٨",
    "+٩٦٦٥١٢٣٤٥٦٧٨",
    "۰۵۱۲۳۴۵۶۷۸",
    "\u200f0512345678\u200e",
  ])("accepts %j", (input) => {
    expect(parseMobile(input, "SA")).toBe("+966512345678");
  });

  it.each([
    "",
    "   ",
    "0112345678", // Riyadh landline
    "+966112345678",
    "051234567",
    "05123456789",
    "0412345678",
    "abc",
    "0512345678 ext. 5",
    "call 0512345678",
    "+0000",
    "0".repeat(31),
  ])("rejects %j", (input) => {
    expect(parseMobile(input, "SA")).toBeNull();
  });

  it("uses the chosen country, and + overrides it", () => {
    expect(parseMobile("07400123456", "GB")).toBe("+447400123456");
    expect(parseMobile("+966512345678", "GB")).toBe("+966512345678");
  });

  it("falls back to Saudi Arabia for an unknown country", () => {
    for (const value of [null, undefined, "", "XX", "sa", 5]) expect(toCountry(value)).toBe("SA");
    expect(toCountry("EG")).toBe("EG");
  });

  it.each(["en", "ar"] as const)("lists countries with their calling code (%s)", (locale) => {
    const saudi = countryOptions(locale).find((option) => option.code === "SA")!;
    expect(saudi.label).toContain("\u2066+966\u2069");
    expect(saudi.label).toContain(locale === "en" ? "Saudi Arabia" : "السعودية");
  });

  it("converts only Arabic-Indic and Persian digits", () => {
    expect(toAsciiDigits("٠١٢٣٤٥٦٧٨٩ ۰۱۲۳۴۵۶۷۸۹ a+-")).toBe("0123456789 0123456789 a+-");
  });
});

describe("return path", () => {
  it.each(["/", "/inbox", "/household?from=test", "/lists/1#items"])("keeps %j", (path) => {
    expect(safeReturnPath(path)).toBe(path);
  });

  it.each([
    "//evil.com",
    "/\\evil.com",
    "\\\\evil.com",
    "https://evil.com",
    "HTTP:evil.com",
    "javascript:alert(1)",
    "evil.com",
    // Read as another site's address, but not one that can be parsed.
    "//",
    "///",
    "//[",
    "//%",
    "//evil.com:99999",
    "%2F%2Fevil.com",
    "/.//evil.com",
    "/%2e//evil.com",
    "/%2e%2e//evil.com",
    "/a/..//evil.com",
    "/\t/evil.com",
    "/\n/evil.com",
    "/\r\n/evil.com",
    "/\u0000inbox",
    "/sign-in",
    "/sign-in?next=/inbox",
    "",
    undefined,
    null,
    ["/inbox"],
  ])("turns %j into /", (path) => {
    expect(safeReturnPath(path)).toBe("/");
  });

  it.each(["/%2F%2Fevil.com", "/%5Cevil.com", "/ /evil.com", "/@evil.com"])(
    "never lets %j leave the site",
    (path) => {
      const result = safeReturnPath(path);
      expect(result.startsWith("//")).toBe(false);
      expect(new URL(result, "https://app.example").origin).toBe("https://app.example");
    },
  );

  it("builds the sign-in address", () => {
    expect(signInPath("/inbox")).toBe("/sign-in?next=%2Finbox");
    expect(signInPath("/")).toBe("/sign-in");
    expect(signInPath("//evil.com")).toBe("/sign-in");
    expect(signInPath("//")).toBe("/sign-in");
  });
});

describe("client address", () => {
  // The tests below that are not about the warning still cause it.
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("is unknown without a trusted proxy", () => {
    expect(clientIp("203.0.113.1", 0)).toBeUndefined();
    expect(clientIp(null, 1)).toBeUndefined();
  });

  it("counts from the end, so made-up entries on the left are ignored", () => {
    expect(clientIp("1.1.1.1, 2.2.2.2, 203.0.113.1", 1)).toBe("203.0.113.1");
    expect(clientIp("1.1.1.1, 203.0.113.1, 10.0.0.1", 2)).toBe("203.0.113.1");
  });

  it("ignores a chain that is too short or not an address", () => {
    expect(clientIp("203.0.113.1", 2)).toBeUndefined();
    expect(clientIp("203.0.113.1, unknown", 1)).toBeUndefined();
  });

  it("limits an IPv6 /64 as one, however it is written", () => {
    const network = clientIp("2001:db8:1:2::1", 1);
    expect(network).toBe("2001:db8:1:2::/64");
    expect(clientIp("2001:0DB8:0001:0002:ffff:ffff:ffff:ffff", 1)).toBe(network);
    expect(clientIp("2001:db8:1:3::1", 1)).not.toBe(network);
    expect(clientIp("::ffff:203.0.113.1", 1)).toBe("203.0.113.1");
  });

  it.each([
    ["203.0.113.1:54321", "203.0.113.1"],
    ["[2001:db8::1]:443", "2001:db8:0:0::/64"],
    ["[2001:db8::1]", "2001:db8:0:0::/64"],
    ["2001:db8::1", "2001:db8:0:0::/64"],
    // The last group looks like a port, but a bare IPv6 address has none.
    ["2001:db8::443", "2001:db8:0:0::/64"],
    ["::1", "0:0:0:0::/64"],
    ["::ffff:203.0.113.1", "203.0.113.1"],
    ["[::ffff:203.0.113.1]:443", "203.0.113.1"],
  ])("reads %j", (entry, address) => {
    expect(clientIp(`1.1.1.1, ${entry}`, 1)).toBe(address);
    expect(console.warn).not.toHaveBeenCalled();
  });

  it.each([
    "",
    "unknown",
    "example.com",
    "example.com:80",
    "999.0.0.1",
    "999.0.0.1:80",
    "203.0.113.1:",
    "203.0.113.1:abc",
    "203.0.113.1:80:90",
    "[203.0.113.1]",
    "[203.0.113.1]:80",
    "[2001:db8::1",
    "2001:db8::1]",
    "[2001:db8::1]:",
    "[2001:db8::1]:abc",
    "[2001:db8::1]443",
    "[]",
    "[unknown]:443",
    "<script>",
  ])("rejects %j", (entry) => {
    expect(clientIp(entry, 1)).toBeUndefined();
  });

  it.each([
    ["an unreadable entry", "secret-header-value", 1],
    ["a chain that is too short", "203.0.113.77", 2],
    ["a bad entry after a good one", "203.0.113.77, secret-header-value", 1],
  ])("warns about %s without repeating the header", (_name, header, hops) => {
    expect(clientIp(header, hops)).toBeUndefined();

    expect(console.warn).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(vi.mocked(console.warn).mock.calls);
    expect(logged).toContain("TRUSTED_PROXY_HOPS");
    expect(logged).not.toContain("secret-header-value");
    expect(logged).not.toContain("203.0.113.77");
  });

  it("warns when the header is missing", () => {
    expect(clientIp(null, 1)).toBeUndefined();
    expect(console.warn).toHaveBeenCalledTimes(1);
  });

  it.each([undefined, "", "0"])("does not warn when TRUSTED_PROXY_HOPS is %j", (value) => {
    vi.stubEnv("TRUSTED_PROXY_HOPS", value);
    for (const header of [null, "secret-header-value", "203.0.113.1"]) {
      expect(clientIp(header, trustedProxyHops())).toBeUndefined();
    }
    expect(console.warn).not.toHaveBeenCalled();
  });
});

describe("session cookie", () => {
  it("is HttpOnly, Lax, for the whole site and 30 days", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(sessionCookieOptions()).toEqual({
      path: "/",
      maxAge: 30 * 24 * 60 * 60,
      sameSite: "lax",
      httpOnly: true,
      secure: true,
    });
    vi.stubEnv("NODE_ENV", "development");
    expect(sessionCookieOptions().secure).toBe(false);
  });

  const request = (method: string, accept: string, cookie?: string) =>
    new NextRequest("http://localhost/inbox", {
      method,
      headers: cookie ? { accept, cookie } : { accept },
    });

  it("is renewed when a page is opened", () => {
    const set = proxy(request("GET", "text/html", "session=abc")).cookies.get("session");
    expect(set).toMatchObject({ value: "abc", maxAge: 2_592_000, httpOnly: true, path: "/" });
  });

  it.each([
    ["a form post", "POST", "text/html", "session=abc"],
    ["a data request", "GET", "*/*", "session=abc"],
    ["a visitor", "GET", "text/html", undefined],
  ])("is left alone on %s", (_name, method, accept, cookie) => {
    expect(proxy(request(method, accept, cookie)).cookies.get("session")).toBeUndefined();
  });

  it("does not run for the API", () => {
    const matcher = new RegExp(`^${config.matcher[0]}$`);
    expect(matcher.test("/api/health")).toBe(false);
    expect(matcher.test("/inbox")).toBe(true);
  });
});
