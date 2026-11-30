// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { addFrontmatter, clearFormatting, formatState, setHeading, toggleBlock, toggleCallout, toggleCodeBlock, toggleInline, toggleLink, type Inline } from "./format";
import type { Edit } from "./textEdit";

/** `text` with `|` as the caret, or `«` … `»` as the selection, as the value and the selection it stands for. */
function at(text: string): { value: string; start: number; end: number } {
  const caret = text.includes("«") ? -1 : text.indexOf("|");
  if (caret >= 0) return { value: text.slice(0, caret) + text.slice(caret + 1), start: caret, end: caret };
  const open = text.indexOf("«");
  const close = text.indexOf("»");
  return { value: text.slice(0, open) + text.slice(open + 1, close) + text.slice(close + 1), start: open, end: close - 1 };
}

/** The edit applied, written back with the caret or the selection in the same notation. */
function shown(value: string, edit: Edit): string {
  const after = value.slice(0, edit.start) + edit.text + value.slice(edit.end);
  if (edit.selStart === edit.selEnd) return after.slice(0, edit.selStart) + "|" + after.slice(edit.selStart);
  return after.slice(0, edit.selStart) + "«" + after.slice(edit.selStart, edit.selEnd) + "»" + after.slice(edit.selEnd);
}

const run = (text: string, f: (value: string, start: number, end: number) => Edit) => {
  const { value, start, end } = at(text);
  return shown(value, f(value, start, end));
};

const inline = (kind: Inline) => (v: string, s: number, e: number) => toggleInline(v, s, e, kind);

describe("toggleInline", () => {
  const marks: [Inline, string][] = [
    ["bold", "**"],
    ["italic", "*"],
    ["strike", "~~"],
    ["highlight", "=="],
    ["code", "`"],
  ];

  it.each(marks)("wraps the selection in %s and keeps it selected", (kind, m) => {
    expect(run("say «hello» now", inline(kind))).toBe(`say ${m}«hello»${m} now`);
  });

  it.each(marks)("takes %s off again, the text as it was", (kind, m) => {
    expect(run(`say ${m}«hello»${m} now`, inline(kind))).toBe("say «hello» now");
  });

  it.each(marks)("wraps the word under the caret in %s", (kind, m) => {
    expect(run("say hel|lo now", inline(kind))).toBe(`say ${m}hel|lo${m} now`);
  });

  it.each(marks)("puts empty %s markers at a caret outside a word, the caret between them", (kind, m) => {
    expect(run("say | now", inline(kind))).toBe(`say ${m}|${m} now`);
  });

  it("takes bold off anywhere inside the span, not only around the word", () => {
    expect(run("a **hello wo|rld** b", inline("bold"))).toBe("a hello wo|rld b");
  });

  it("takes bold off when the selection holds the markers too", () => {
    expect(run("a «**hello**» b", inline("bold"))).toBe("a «hello» b");
  });

  it("leaves the spaces at the selection's edges outside the markers", () => {
    expect(run("a« hello »b", inline("bold"))).toBe("a **«hello»** b");
  });

  it("stacks italic on bold and takes either off on its own", () => {
    const both = run("**hel|lo**", inline("italic"));
    expect(both).toBe("***hel|lo***");
    expect(run(both, inline("bold"))).toBe("*hel|lo*");
    expect(run(both, inline("italic"))).toBe("**hel|lo**");
  });

  it("wraps each line of a selection over several lines", () => {
    expect(run("«one\ntwo»", inline("bold"))).toBe("**«one**\n**two»**");
    expect(run("**«one**\n**two»**", inline("bold"))).toBe("«one\ntwo»");
  });

  it("round-trips: twice is the text unchanged, byte for byte", () => {
    for (const text of ["x «a b» y", "x a|b y", "x | y", "«é ü»", "> quoted «word»", "- [ ] task «word»"])
      for (const [kind] of marks) expect(run(run(text, inline(kind)), inline(kind))).toBe(text);
  });
});

describe("formatState", () => {
  const state = (text: string) => {
    const { value, start, end } = at(text);
    return formatState(value, start, end);
  };

  it("names the inline formats around the caret", () => {
    expect([...state("a **b ~~c|~~** d").inline].sort()).toEqual(["bold", "strike"]);
    expect([...state("a *b|* c").inline]).toEqual(["italic"]);
    expect([...state("a ==b|== `c`").inline]).toEqual(["highlight"]);
    expect([...state("a `b|` c").inline]).toEqual(["code"]);
    expect([...state("a b| c").inline]).toEqual([]);
  });

  it("doesn't take a single star or an underscore in a word for italic", () => {
    expect([...state("2 * 3 = 6|").inline]).toEqual([]);
    expect([...state("snake_ca|se_name").inline]).toEqual([]);
    expect([...state("an _ita|lic_ word").inline]).toEqual(["italic"]);
  });

  it("doesn't read markers inside inline code", () => {
    expect([...state("`**no|t**`").inline]).toEqual(["code"]);
  });

  it("follows the line's heading level", () => {
    expect(state("## Tit|le").heading).toBe(2);
    expect(state("###### x|").heading).toBe(6);
    expect(state("plain|").heading).toBe(0);
    expect(state("#hashtag|").heading).toBe(0);
  });

  it("names the line's block", () => {
    expect(state("- it|em").block).toBe("bullet");
    expect(state("  * it|em").block).toBe("bullet");
    expect(state("3. it|em").block).toBe("numbered");
    expect(state("- [x] do|ne").block).toBe("task");
    expect(state("> - in a quote|").block).toBe("bullet");
    expect(state("> a quote|").quote).toBe(true);
    expect(state("plain|").block).toBeNull();
  });

  it("knows the callout the caret is in, from any of its lines", () => {
    expect(state("> [!question] Why?\n> because|").callout).toBe("question");
    expect(state("> [!tip]- Folded|").callout).toBe("tip");
    expect(state("> just a quote|").callout).toBeNull();
    expect(state("> [!note]\n\n> other|").callout).toBeNull();
  });

  it("knows a link and a code block", () => {
    expect(state("see [[No|te]]").link).toBe(true);
    expect(state("see [text](u|rl)").link).toBe(true);
    expect(state("see no|te").link).toBe(false);
    expect(state("```\nco|de\n```").codeBlock).toBe(true);
    expect(state("```\ncode\n```\nafter|").codeBlock).toBe(false);
  });
});

describe("setHeading", () => {
  const to = (level: number) => (v: string, s: number, e: number) => setHeading(v, s, e, level);

  it("makes a paragraph a heading, the caret staying in the text", () => {
    expect(run("Tit|le", to(2))).toBe("## Tit|le");
  });

  it("changes a heading's level", () => {
    expect(run("## Tit|le", to(4))).toBe("#### Tit|le");
    expect(run("### Tit|le", to(1))).toBe("# Tit|le");
  });

  it("makes a heading a paragraph again, by Paragraph or by its own level", () => {
    expect(run("## Tit|le", to(0))).toBe("Tit|le");
    expect(run("## Tit|le", to(2))).toBe("Tit|le");
  });

  it("leaves a #tag at the line's start alone", () => {
    expect(run("#tag he|re", to(1))).toBe("# #tag he|re");
  });
});

describe("toggleBlock", () => {
  it("makes lines a list and plain again", () => {
    expect(run("it|em", (v, s, e) => toggleBlock(v, s, e, "bullet"))).toBe("- it|em");
    expect(run("- it|em", (v, s, e) => toggleBlock(v, s, e, "bullet"))).toBe("it|em");
  });

  it("numbers the lines of a selection from 1", () => {
    expect(run("«a\nb\nc»", (v, s, e) => toggleBlock(v, s, e, "numbered"))).toBe("«1. a\n2. b\n3. c»");
    expect(run("«1. a\n2. b\n3. c»", (v, s, e) => toggleBlock(v, s, e, "numbered"))).toBe("«a\nb\nc»");
  });

  it("turns one kind of list into another", () => {
    expect(run("- it|em", (v, s, e) => toggleBlock(v, s, e, "task"))).toBe("- [ ] it|em");
    expect(run("- [x] it|em", (v, s, e) => toggleBlock(v, s, e, "numbered"))).toBe("1. it|em");
    expect(run("- [ ] it|em", (v, s, e) => toggleBlock(v, s, e, "task"))).toBe("it|em");
  });

  it("keeps a list's indent and a quote around it", () => {
    expect(run("  it|em", (v, s, e) => toggleBlock(v, s, e, "bullet"))).toBe("  - it|em");
    expect(run("> it|em", (v, s, e) => toggleBlock(v, s, e, "bullet"))).toBe("> - it|em");
  });

  it("leaves blank lines of a selection blank", () => {
    expect(run("«a\n\nb»", (v, s, e) => toggleBlock(v, s, e, "bullet"))).toBe("«- a\n\n- b»");
  });

  it("quotes and unquotes, empty lines included, so the quote stays one", () => {
    expect(run("«a\n\nb»", (v, s, e) => toggleBlock(v, s, e, "quote"))).toBe("«> a\n> \n> b»");
    expect(run("«> a\n> \n> b»", (v, s, e) => toggleBlock(v, s, e, "quote"))).toBe("«a\n\nb»");
  });
});

describe("toggleCallout", () => {
  const callout = (type: string) => (v: string, s: number, e: number) => toggleCallout(v, s, e, type);

  it("starts a callout at an empty line, the caret in its body", () => {
    expect(run("|", callout("question"))).toBe("> [!question]\n> |");
  });

  it("makes the lines touched its body", () => {
    expect(run("«one\ntwo»", callout("note"))).toBe("> [!note]\n> «one\n> two»");
  });

  it("gives a quote a callout's head", () => {
    expect(run("> a quo|te", callout("tip"))).toBe("> [!tip]\n> a quo|te");
  });

  it("changes the type of the callout the caret is in, its title and fold kept", () => {
    expect(run("> [!note]- Title\n> bo|dy", callout("warning"))).toBe("> [!warning]- Title\n> bo|dy");
  });

  it("takes the callout off by its own type, its title kept as a line", () => {
    expect(run("> [!question] Why?\n> bec|ause", callout("question"))).toBe("Why?\nbec|ause");
    expect(run("> [!question]\n> bec|ause", callout("question"))).toBe("bec|ause");
  });
});

describe("toggleLink", () => {
  it("makes the selection or the word a wiki link", () => {
    expect(run("see «Plan»", toggleLink)).toBe("see [[«Plan»]]");
    expect(run("see Pl|an", toggleLink)).toBe("see [[Pl|an]]");
    expect(run("see |", toggleLink)).toBe("see [[|]]");
  });

  it("takes a link off, its text kept", () => {
    expect(run("see [[Pl|an]] now", toggleLink)).toBe("see Pl|an now");
    expect(run("see [[Plan|the «pl»an]] now", toggleLink)).toBe("see the «pl»an now");
    expect(run("see [the pl|an](/Plan.md) now", toggleLink)).toBe("see the pl|an now");
  });
});

describe("toggleCodeBlock", () => {
  it("fences the lines touched, and an empty line with the caret inside", () => {
    expect(run("«a\nb»", toggleCodeBlock)).toBe("```\n«a\nb»\n```");
    expect(run("|", toggleCodeBlock)).toBe("```\n|\n```");
  });

  it("takes the fences off again", () => {
    expect(run("x\n```\nco|de\n```\ny", toggleCodeBlock)).toBe("x\nco|de\ny");
  });
});

describe("clearFormatting", () => {
  it("takes every inline format off the selection, links to their text, wiki links kept", () => {
    expect(run("«**a** *b* ~~c~~ ==d== `e` [f](g) [[h]]»", clearFormatting)).toBe("«a b c d e f [[h]]»");
  });

  it("takes off a format the selection is inside", () => {
    expect(run("**al«ph»a** rest", clearFormatting)).toBe("al«ph»a rest");
  });

  it("leaves what is outside the selection", () => {
    expect(run("**a** «plain» *b*", clearFormatting)).toBe("**a** «plain» *b*");
  });
});

describe("addFrontmatter", () => {
  it("puts a properties block with an empty tags list at the very top, the caret in the list", () => {
    expect(run("# Plan\n\nText|", addFrontmatter)).toBe("---\ntags: [|]\n---\n# Plan\n\nText");
    expect(run("|", addFrontmatter)).toBe("---\ntags: [|]\n---\n");
  });

  it("is offered only where the note has no frontmatter yet", () => {
    const state = (text: string) => formatState(at(text).value, at(text).start, at(text).end);
    expect(state("# Plan|").frontmatter).toBe(false);
    expect(state("---\ntags: [a]\n---\nText|").frontmatter).toBe(true);
    expect(state("---\n---\nText|").frontmatter).toBe(true);
    // A thematic break further down is no frontmatter.
    expect(state("Text\n\n---\n|").frontmatter).toBe(false);
  });
});

describe("a long line, read in linear time", () => {
  it.each([
    ["brackets", "[[".repeat(25_000)],
    ["half Markdown links", "[a](".repeat(12_500)],
    ["strike marks", "~~a ".repeat(12_500)],
    ["highlight marks", "==a ".repeat(12_500)],
    ["code spans", "`a` ".repeat(12_500)],
    ["underscores and asterisks", " _a".repeat(8_000) + " a*".repeat(8_000)],
  ])("of %s, for the toolbar's state and its edits", (_, line) => {
    const value = `${line}\nText.\n`;
    const started = performance.now();
    formatState(value, 0, 0);
    toggleLink(value, 0, 0);
    clearFormatting(value, 0, 0);
    expect(performance.now() - started).toBeLessThan(200);
  });
});
