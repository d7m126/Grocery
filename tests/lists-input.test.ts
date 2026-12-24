import { describe, expect, it } from "vitest";

import { messages } from "@/i18n/messages";
import { formatAmount, formatCount, formatNumber } from "@/lists/format";
import { emptyItem, parseItem, parseListName, UNITS, type ItemValues } from "@/lists/item";

const item = (values: Partial<ItemValues>) => parseItem({ ...emptyItem, name: "Milk", ...values });
const quantity = (typed: string) => {
  const result = item({ quantity: typed });
  return "item" in result ? result.item.quantity : result.error;
};

// One visible character made of a letter and vowel marks.
const marked = "ب\u064e\u0651";
const bidi = [..."\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069"];
const controls = ["\u0000", "\u0007", "\t", "\n", "\r", "\u007f", "\u0085", "\u2028", "\u2029", "\ud800"];
const invisible = ["", "   ", "\u200b", "\u200e\u200f\u061c", "\u2800", "\u3164", "\u064e", "\u00a0"];

describe.each([
  ["list name", 60, (name: string) => parseListName(name), "listNameRequired", "listNameTooLong"],
  ["item name", 80, (name: string) => item({ name }), "itemNameRequired", "itemNameTooLong"],
] as const)("%s", (_, max, parse, required, tooLong) => {
  it(`holds 1 to ${max} visible characters`, () => {
    for (const ok of ["a", "a".repeat(max), "م".repeat(max), marked.repeat(max), "🥛".repeat(max), "7", "?"]) {
      expect(parse(ok)).not.toHaveProperty("error");
    }
    for (const long of ["a".repeat(max + 1), marked.repeat(max + 1), "a" + "\u0301".repeat(max * 4 + 1)]) {
      expect(parse(long)).toEqual({ error: tooLong });
    }
  });

  it("needs something to see", () => {
    for (const nothing of invisible) expect(parse(nothing), JSON.stringify(nothing)).toEqual({ error: required });
  });

  it("refuses control and direction override characters", () => {
    for (const char of [...bidi, ...controls]) {
      expect(parse(`a${char}b`), char.codePointAt(0)!.toString(16)).toEqual({ error: "nameInvalid" });
    }
  });
});

describe("saved text", () => {
  it("is trimmed, without pasted direction marks", () => {
    expect(parseListName(" \u200fWeekly\u200e shop\u061c ")).toEqual({ name: "Weekly shop" });
    expect(item({ name: "  حليب  ", note: " low fat " })).toMatchObject({
      item: { name: "حليب", note: "low fat" },
    });
  });
});

describe("quantity", () => {
  it.each([
    ["", null],
    ["   ", null],
    ["1", "1"],
    [" 2 ", "2"],
    ["1.5", "1.5"],
    [".5", "0.5"],
    ["0.001", "0.001"],
    ["0.1", "0.1"],
    ["0.007", "0.007"],
    ["007", "7"],
    ["2.500", "2.5"],
    ["99999.999", "99999.999"],
    ["100000", "100000"],
    ["100000.000", "100000"],
    ["١٢", "12"],
    ["١٫٥", "1.5"],
    ["\u200f١٠٠٠٠٠", "100000"],
    ["۲٫۲۵", "2.25"],
  ])("%j is %j", (typed, saved) => {
    expect(quantity(typed)).toBe(saved);
  });

  it.each([
    "0", "0.000", "-1", "+1", "100000.001", "100001", "1.0001", "1,5", "1,000", "١،٥", "١٬٠٠٠",
    "1e3", "0x10", "Infinity", "NaN", "abc", ".", "1.2.3", "١٫٥٫٥", "1 000", "½", "9".repeat(30),
  ])("refuses %j", (typed) => {
    expect(quantity(typed)).toBe("quantity");
  });
});

describe("unit and note", () => {
  it("takes the eleven units and no other", () => {
    expect([...UNITS]).toEqual([
      "piece", "kg", "g", "litre", "ml", "pack", "box", "bottle", "can", "bag", "dozen",
    ]);
    for (const unit of UNITS) expect(item({ unit })).toMatchObject({ item: { unit } });
    for (const unit of ["", "ton", "KG", "__proto__", "toString"]) {
      expect(item({ unit })).toMatchObject({ item: { unit: null } });
    }
  });

  it("is optional, up to 200 characters", () => {
    expect(item({})).toEqual({ item: { name: "Milk", quantity: null, unit: null, note: null } });
    for (const nothing of invisible) expect(item({ note: nothing })).toMatchObject({ item: { note: null } });
    expect(item({ note: marked.repeat(200) })).toHaveProperty("item");
    expect(item({ note: "a".repeat(201) })).toEqual({ error: "noteTooLong" });
    for (const char of [...bidi, "\n", "\u0000"]) {
      expect(item({ note: `a${char}b` })).toEqual({ error: "noteInvalid" });
    }
  });
});

describe("formatting", () => {
  const counts = [0, 1, 2, 3, 10, 11, 99, 100, 101, 102, 103, 111, 200];

  it("counts items with English plurals", () => {
    expect(counts.map((n) => formatCount("en", n, messages.en.lists.itemCount))).toEqual([
      "No items", "1 item", "2 items", "3 items", "10 items", "11 items", "99 items",
      "100 items", "101 items", "102 items", "103 items", "111 items", "200 items",
    ]);
  });

  it("counts items with Arabic plurals and digits", () => {
    expect(counts.map((n) => formatCount("ar", n, messages.ar.lists.itemCount))).toEqual([
      "لا توجد أغراض", "غرض واحد", "غرضان", "٣ أغراض", "١٠ أغراض", "١١ غرضًا", "٩٩ غرضًا",
      "١٠٠ غرض", "١٠١ غرض", "١٠٢ غرض", "١٠٣ أغراض", "١١١ غرضًا", "٢٠٠ غرض",
    ]);
  });

  it("writes numbers in the reader's digits, and the form accepts them back", () => {
    expect(formatNumber("en", 100000)).toBe("100,000");
    expect(formatNumber("ar", 100000)).toBe("١٠٠٬٠٠٠");
    expect(formatNumber("ar", 1.5)).toBe("١٫٥");
    for (const value of ["1", "0.001", "0.007", "1234.567", "99999.999", "100000"]) {
      for (const locale of ["en", "ar"] as const) {
        expect(quantity(formatNumber(locale, Number(value), false)), `${locale} ${value}`).toBe(value);
      }
    }
  });

  it("shows the amount with its unit", () => {
    const en = messages.en.lists.units;
    const ar = messages.ar.lists.units;
    const amount = (q: string | null, unit: (typeof UNITS)[number] | null) => [
      formatAmount("en", { quantity: q, unit }, en),
      formatAmount("ar", { quantity: q, unit }, ar),
    ];
    expect(amount(null, null)).toEqual([null, null]);
    expect(amount(null, "box")).toEqual(["Box", "كرتون"]);
    expect(amount("1.5", null)).toEqual(["1.5", "١٫٥"]);
    expect(amount("1", "bottle")).toEqual(["1 bottle", "زجاجة واحدة"]);
    expect(amount("2", "bottle")).toEqual(["2 bottles", "زجاجتان"]);
    expect(amount("3", "bag")).toEqual(["3 bags", "٣ أكياس"]);
    expect(amount("11", "litre")).toEqual(["11 litres", "١١ لترًا"]);
    expect(amount("100", "can")).toEqual(["100 cans", "١٠٠ علبة"]);
    expect(amount("1.5", "litre")).toEqual(["1.5 litres", "١٫٥ لتر"]);
    expect(amount("100000", "g")).toEqual(["100,000 g", "١٠٠٬٠٠٠ غرام"]);
  });

  it("has a label and a text for every plural of every unit in both languages", () => {
    for (const locale of ["en", "ar"] as const) {
      const { units } = messages[locale].lists;
      expect(Object.keys(units)).toEqual([...UNITS]);
      for (const unit of UNITS) {
        expect(units[unit].name).toBeTruthy();
        for (const n of [1, 2, 3, 11, 100, 0.5]) {
          expect(formatCount(locale, n, units[unit])).not.toMatch(/#|undefined/);
        }
      }
    }
  });
});
