// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { checkReplacement, compile, findAll, replaceAll, replacementOf, type FindOptions } from "./match";

const plain: FindOptions = { regex: false, ignoreCase: false, word: false };
const regex: FindOptions = { ...plain, regex: true };

const pattern = (find: string, options: FindOptions) => {
  const p = compile(find, options);
  if (!(p instanceof RegExp)) throw new Error(p.error);
  return p;
};
const apply = (text: string, find: string, replacement: string, options: FindOptions = regex) =>
  replaceAll(text, pattern(find, options), replacement, options.regex).text;

describe("compile", () => {
  it("reports an invalid pattern instead of throwing", () => {
    const p = compile("(", regex);
    expect(p).toEqual({ error: expect.any(String) });
  });

  it("rejects a pattern that is only valid wrapped for a word", () => {
    expect(compile("a)(b", { ...regex, word: true })).toEqual({ error: expect.any(String) });
  });

  it("escapes a literal find", () => {
    expect(findAll("a.c abc", pattern("a.c", plain))).toEqual([{ start: 0, end: 3 }]);
  });

  it("matches a word only between non-word characters, with regex too", () => {
    expect(findAll("cat concat cat_ cat.", pattern("cat", { ...plain, word: true }))).toEqual([
      { start: 0, end: 3 },
      { start: 16, end: 19 },
    ]);
    expect(findAll("ab abc ab", pattern("ab|abc", { ...regex, word: true })).length).toBe(3);
    expect(findAll("Überx Über", pattern("Über", { ...plain, word: true }))).toEqual([{ start: 6, end: 10 }]);
  });

  it("counts only decimal digits as word characters, as the server does", () => {
    // "²" is a number but no decimal digit.
    for (const options of [plain, regex]) {
      expect(findAll("Kumbu² and Kumbu2", pattern("Kumbu", { ...options, word: true }))).toEqual([{ start: 0, end: 5 }]);
    }
  });

  it("ignores case across Unicode", () => {
    expect(findAll("Über über", pattern("über", { ...plain, ignoreCase: true })).length).toBe(2);
  });
});

describe("findAll", () => {
  it("stops on empty matches", () => {
    expect(findAll("abc", pattern("x*", regex))).toEqual([
      { start: 0, end: 0 },
      { start: 1, end: 1 },
      { start: 2, end: 2 },
      { start: 3, end: 3 },
    ]);
  });

  it("stops at the limit", () => {
    expect(findAll("aaaa", pattern("a", plain), 2).length).toBe(2);
  });

  it("does not split a surrogate pair on an empty match", () => {
    expect(findAll("😀", pattern("x*", regex))).toEqual([
      { start: 0, end: 0 },
      { start: 2, end: 2 },
    ]);
  });
});

describe("replacement", () => {
  it("replaces with groups", () => {
    expect(apply("Hecate 2024, Hecate 2025", "Hecate (\\d+)", "$1 Hecate")).toBe("2024 Hecate, 2025 Hecate");
  });

  it("replaces with named groups", () => {
    expect(apply("2024", "(?<y>\\d{4})", "[$<y>]")).toBe("[2024]");
  });

  it("keeps the whole match and dollars, and $0 literal", () => {
    expect(apply("2024", "\\d+", "<$&> $$ $0")).toBe("<2024> $ $0");
  });

  it("keeps $01 literal", () => {
    expect(apply("2024", "(\\d+)", "$01")).toBe("$01");
  });

  it("reads $10 as group 1 and a digit when there is one group", () => {
    expect(apply("2024", "(\\d+)", "$10")).toBe("20240");
  });

  it("reads two digits where that group exists", () => {
    expect(apply("abcdefghijkl", "(a)(b)(c)(d)(e)(f)(g)(h)(i)(j)(k)(l)", "$12")).toBe("l");
  });

  it("keeps a group that does not exist literal", () => {
    expect(apply("2024", "(\\d+)", "$2")).toBe("$2");
  });

  it("keeps an unknown or numeric name literal", () => {
    expect(apply("2024", "(?<y>\\d+)", "<$<z>>")).toBe("<$<z>>");
    expect(apply("2024", "(\\d+)", "$<1>")).toBe("$<1>");
    expect(apply("2024", "(\\d+)", "$<nope>")).toBe("$<nope>");
  });

  it("reads the text inside an unknown name like any other", () => {
    expect(apply("x", "(x)", "$<$1>")).toBe("$<x>");
  });

  it("keeps an unclosed name literal, as the server does", () => {
    expect(apply("2024", "(?<y>\\d+)", "$<y")).toBe("$<y");
  });

  it("uses the replacement literally without regex", () => {
    expect(apply("Hecate is the plan.", "Hecate", "$1 $&", plain)).toBe("$1 $& is the plan.");
  });

  it("inserts at every line start with ^", () => {
    expect(apply("a\nb\n", "^", "> ")).toBe("> a\n> b\n> ");
  });

  it("gives the replacement of one match", () => {
    const p = pattern("(\\d)(\\d)", regex);
    expect(replacementOf("12 34", { start: 3, end: 5 }, p, "$2$1", true)).toBe("43");
    expect(replacementOf("12 34", { start: 3, end: 5 }, p, "$2$1", false)).toBe("$2$1");
  });

  it("sees a lookbehind's context for one match", () => {
    const p = pattern("(?<=a)b", regex);
    expect(replacementOf("ab", { start: 1, end: 2 }, p, "[$&]", true)).toBe("[b]");
  });

  it("reports the changed region and the count", () => {
    const r = replaceAll("a x b x c", pattern("x", plain), "yy", false);
    expect(r).toEqual({ text: "a yy b yy c", count: 2, first: 2, last: 7 });
  });

  it("changes nothing when nothing matches", () => {
    expect(replaceAll("abc", pattern("z", plain), "y", false)).toEqual({ text: "abc", count: 0, first: 0, last: 0 });
  });
});

describe("checkReplacement", () => {
  it.each(["${y}", "$`", "$'", "$_", "$+", "$<$_>"])("refuses %s", (r) => {
    expect(checkReplacement(r)).toContain("$<name>");
  });

  it.each(["$1", "$<y>", "$&", "$$", "$$_", "$<y", "$<nope>", "plain", "$0"])("accepts %s", (r) => {
    expect(checkReplacement(r)).toBeNull();
  });
});
