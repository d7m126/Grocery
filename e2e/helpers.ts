import type { BrowserContext, Page } from "@playwright/test";

export type Locale = "en" | "ar";

/** Saves the language choice, as the language switch would. */
export async function setLocale(context: BrowserContext, baseURL: string, locale: string) {
  await context.addCookies([{ name: "locale", value: locale, url: baseURL }]);
}

/** WCAG contrast of every visible text against the background behind it. */
export async function lowContrastTexts(page: Page) {
  return page.evaluate(() => {
    const rgba = (color: string) => {
      const [r, g, b, a = 1] = color.match(/[\d.]+/g)!.map(Number);
      return { rgb: [r, g, b], a };
    };
    const luminance = (rgb: number[]) => {
      const [r, g, b] = rgb.map((value) => {
        const c = value / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const background = (element: Element | null): number[] => {
      for (; element; element = element.parentElement) {
        const { rgb, a } = rgba(getComputedStyle(element).backgroundColor);
        if (a > 0) return rgb;
      }
      return [255, 255, 255];
    };

    return [...document.body.querySelectorAll<HTMLElement>("*")]
      .filter(
        (element) =>
          element.checkVisibility() &&
          [...element.childNodes].some((n) => n.nodeType === 3 && n.textContent?.trim()) &&
          !["SCRIPT", "STYLE"].includes(element.tagName),
      )
      .map((element) => {
        const style = getComputedStyle(element);
        const [light, dark] = [
          luminance(rgba(style.color).rgb),
          luminance(background(element)),
        ].sort((a, b) => b - a);
        const size = parseFloat(style.fontSize);
        const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
        return {
          text: element.textContent,
          ratio: (light + 0.05) / (dark + 0.05),
          required: large ? 3 : 4.5,
        };
      })
      .filter(({ ratio, required }) => ratio < required);
  });
}
