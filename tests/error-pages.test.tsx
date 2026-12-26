import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import ErrorPage from "@/app/error";
import GlobalError from "@/app/global-error";
import { LocaleProvider } from "@/i18n/client";
import { locales } from "@/i18n/locales";
import { messages } from "@/i18n/messages";

const retry = () => {};

describe("error page", () => {
  it.each(locales)("is written in the chosen language (%s)", (locale) => {
    const html = renderToStaticMarkup(
      <LocaleProvider locale={locale}>
        <ErrorPage retry={retry} />
      </LocaleProvider>,
    );
    const { error } = messages[locale];

    expect(html).toContain(`<h1>${error.title}</h1>`);
    expect(html).toContain(`<p>${error.text}</p>`);
    expect(html).toContain(`>${error.retry}</button>`);
    // The way out when the tabs are missing.
    expect(html).toContain(`href="/">${messages[locale].notFound.home}</a>`);
  });
});

describe("global error page", () => {
  it("shows every language, each with its own lang and dir", () => {
    const html = renderToStaticMarkup(createElement(GlobalError, { retry }));

    expect(html).toContain('<html lang="ar" dir="rtl">');
    expect(html).toContain('<section lang="en" dir="ltr"');
    expect(html).toContain('<section lang="ar" dir="rtl"');
    for (const locale of locales) {
      expect(html).toContain(messages[locale].error.title);
      expect(html).toContain(messages[locale].error.retry);
    }
    const title = locales.map((locale) => messages[locale].error.title).join(" | ");
    expect(html).toContain(`<title>${title}</title>`);
  });
});
