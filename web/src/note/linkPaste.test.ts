// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { linkPaste } from "./linkPaste";

const text = "Read the plan today.";
const start = text.indexOf("the plan");
const end = start + "the plan".length;

describe("pasting a URL onto selected text", () => {
  it("makes the selection a link to the URL, the caret after it", () => {
    const url = "https://example.org/plan?x=1#top";
    expect(linkPaste(text, start, end, url)).toEqual({ start, end, text: `[the plan](${url})`, selStart: start + `[the plan](${url})`.length, selEnd: start + `[the plan](${url})`.length });
  });

  it.each(["http://example.org", "mailto:ada@example.org", "  https://example.org/a\n"])("takes %j, trimmed", (url) => {
    expect(linkPaste(text, start, end, url)?.text).toBe(`[the plan](${url.trim()})`);
  });

  it("puts a URL with brackets or spaces in angle brackets, as CommonMark allows", () => {
    expect(linkPaste(text, start, end, "https://en.wikipedia.org/wiki/Kumbu_(river)")?.text).toBe("[the plan](<https://en.wikipedia.org/wiki/Kumbu_(river)>)");
  });

  it.each([
    ["nothing selected", text, start, start, "https://example.org"],
    ["text that isn't one URL", text, start, end, "see https://example.org"],
    ["a scheme that isn't the web or mail", text, start, end, "javascript:alert(1)"],
    ["a selection over a line break", "one\ntwo", 0, 7, "https://example.org"],
    ["a selection that is a URL itself", "https://old.example.org", 0, 23, "https://example.org"],
    ["a selection that is a link already", "[plan](https://old.example.org)", 0, 31, "https://example.org"],
  ])("leaves the paste as it is for %s", (_, value, from, to, pasted) => {
    expect(linkPaste(value, from, to, pasted)).toBeNull();
  });
});
