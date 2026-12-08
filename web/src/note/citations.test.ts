// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { findCitations, isCitationKey, zoteroUrl } from "./citations";

const keys = (text: string) => findCitations(text).map((g) => g.parts.filter((p) => "key" in p).map((p) => (p as { key: string }).key));

describe("citation keys", () => {
  it("reads Pandoc's keys and no other", () => {
    for (const key of ["smith2024", "Smith_2024a", "_x", "2024smith", "doi:10.1000/182", "a-b.c"]) expect(isCitationKey(key)).toBe(true);
    for (const key of ["", "-smith", "smith.", "smith 2024", "smith;doe", "@smith", "k".repeat(201)]) expect(isCitationKey(key)).toBe(false);
  });

  it("finds bracketed groups with one or more keys, prefixes and locators", () => {
    expect(keys("As shown [@smith2024] and [see @smith2024, p. 12; -@doe2020].")).toEqual([["smith2024"], ["smith2024", "doe2020"]]);
    const [group] = findCitations("x [see @a, p. 12; @b] y");
    expect(group.start).toBe(2);
    expect(group.end).toBe(21);
    expect(group.parts).toEqual([{ text: "see " }, { key: "a" }, { text: ", p. 12; " }, { key: "b" }]);
  });

  it("ends a key before trailing punctuation", () => {
    expect(findCitations("[@smith2024.]")[0].parts).toEqual([{ key: "smith2024" }, { text: "." }]);
  });

  it("leaves wiki links, footnotes, bare keys, e-mail addresses and brackets without a key alone", () => {
    expect(keys("[[@smith2024]] [^1] @smith2024 [mail me@example.org] [nothing here] [x]@y")).toEqual([]);
  });

  it("skips groups the source escapes", () => {
    expect(keys("\\[@a] [@b]")).toEqual([["b"]]);
  });

  it("links to the item in Zotero by its key", () => {
    expect(zoteroUrl("doi:10.1000/182")).toBe("zotero://select/items/@doi%3A10.1000%2F182");
  });
});
