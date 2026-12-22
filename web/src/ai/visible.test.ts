// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { visible } from "./visible";

describe("a prompt's text as it is shown before it is accepted (deepened AI actions spec §2.2)", () => {
  it("leaves what one can see as it is", () => {
    const text = "---\nmode: show\n---\n\tGrüße, 世界! 🐝 e\u0301\n";
    expect(visible(text)).toBe(text);
  });

  it.each([
    ["a direction override", "\u202e", "202E"],
    ["a zero-width space", "\u200b", "200B"],
    ["a carriage return", "\r", "000D"],
    ["a no-break space", "\u00a0", "00A0"],
    ["a line separator", "\u2028", "2028"],
    ["a variation selector", "\ufe0f", "FE0F"],
    ["a variation selector of the supplement", "\u{e0100}", "E0100"],
    ["a tag", "\u{e0041}", "E0041"],
    ["a Hangul filler", "\u3164", "3164"],
    ["the blank Braille pattern", "\u2800", "2800"],
    ["a private-use character", "\ue000", "E000"],
    ["half a surrogate pair", "\ud800", "D800"],
  ])("shows %s by its code", (_, char, code) => {
    expect(visible(`a${char}b`)).toBe(`a⟨U+${code}⟩b`);
  });
});
