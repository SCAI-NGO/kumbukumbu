// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { noSpellRanges } from "./noSpell";

/** The text of each range spell checking leaves alone. */
const skipped = (text: string) => noSpellRanges(text).map(([from, to]) => text.slice(from, to));

describe("what spell checking leaves alone", () => {
  it("the frontmatter and fenced code, whole", () => {
    expect(skipped("---\nlang: [de, en]\n---\nText\n\n```js\nconst x = 1;\n```\nMore")).toEqual(["---\nlang: [de, en]\n---", "```js\nconst x = 1;\n```"]);
  });

  it("inline code, formulas and comments", () => {
    expect(skipped("Run `pnpm tset` for $\\alpha + \\beta$ and $$x^2$$ <!-- nte --> %% hiden %%")).toEqual([
      "`pnpm tset`",
      "$\\alpha + \\beta$",
      "$$x^2$$",
      "<!-- nte -->",
      "%% hiden %%",
    ]);
  });

  it("wikilinks, embeds, link destinations, URLs and addresses, but a link's text is checked", () => {
    expect(skipped("See [[Harbur]] and ![[map.png]], [the harbour](https://exmple.org/a) or <https://x.io> www.kumbu.app, https://a.b/c?d=e, ada@exmple.org")).toEqual([
      "[[Harbur]]",
      "![[map.png]]",
      "(https://exmple.org/a)",
      "<https://x.io>",
      "www.kumbu.app",
      "https://a.b/c?d=e",
      "ada@exmple.org",
    ]);
  });

  it("tags, block ids, footnote marks and HTML tags, not a heading's text", () => {
    expect(skipped("# Haeding\nA line #projct/kumbu ^blok-1\nA mark[^nte] and <span class=\"x\">text</span>")).toEqual(["#projct/kumbu", "^blok-1", "[^nte]", '<span class="x">', "</span>"]);
  });

  it("nothing in plain prose", () => {
    expect(skipped("The keeper winds the clockwork, costs $5 and $6.")).toEqual([]);
  });
});
