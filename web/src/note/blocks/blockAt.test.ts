// SPDX-License-Identifier: AGPL-3.0-or-later
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { describe, expect, it } from "vitest";
import { remarkDisplayParagraph } from "../math";
import { mathCases } from "../prepareMath.cases";
import { prepareMath, remarkRestoreDollars } from "../prepareMath";
import { blockAt, blocksAt, blockText, withPrefix, type Block } from "./blockAt";

/** The block at `‸` in `marked`, with its text as the editor gets it. */
function at(marked: string) {
  const caret = marked.indexOf("‸");
  const source = marked.slice(0, caret) + marked.slice(caret + 1);
  const block = blockAt(source, caret);
  return block && { kind: block.kind, text: blockText(source, block), prefix: block.prefix };
}

const table = "| a | b |\n|---|:-:|\n| 1 | 2 |";

describe("blockAt finds tables", () => {
  it("on every line, from the first character to the last", () => {
    for (let caret = 0; caret <= table.length; caret++) expect(blockAt(table, caret)).toEqual({ kind: "table", start: 0, end: table.length, prefix: "" });
  });

  it.each([
    ["without outer pipes", "a | b\n--- | ---\n1 | 2"],
    ["with padding and spaces around its pipes", "|  a  | b |\n|  :--- | ---: |  \n| 1 | 2 |"],
    ["with ragged rows", "| a | b |\n|---|---|\n| 1 |\n| 1 | 2 | 3 |"],
    ["with no body rows", "| a |\n|---|"],
    ["right after a paragraph's line, as GFM lets it", "text\n| a |\n|---|\n| 1 |", "| a |\n|---|\n| 1 |"],
  ])("%s", (_, source, text = source) => {
    const block = blockAt(source, source.length);
    expect(block?.kind).toBe("table");
    expect(blockText(source, block!)).toBe(text);
  });

  it("takes its settings comment directly above into the block, in a quote too, and no other comment", () => {
    const settings = "<!-- kumbu:table\nformats:\n  b: date\n-->\n";
    expect(blockAt(settings + table, settings.length + 2)).toEqual({ kind: "table", start: 0, end: settings.length + table.length, prefix: "" });
    expect(blockAt(settings + table, 3)).toEqual({ kind: "table", start: 0, end: settings.length + table.length, prefix: "" });
    const quoted = (settings + table).replace(/^/gm, "> ");
    expect(blockText(quoted, blockAt(quoted, quoted.length)!)).toBe(settings + table);
    for (const other of ["<!-- a note -->\n", settings + "\n", "<!-- kumbu:table\nformats: [a]\n-->\n"]) {
      expect(blockAt(other + table, other.length + 2)).toMatchObject({ start: other.length });
    }
  });

  it("ends at a blank line, a heading, a quote or a list, and leaves a block id below out", () => {
    for (const after of ["\n\nmore", "\n# Next", "\n> quote", "\n- item", "\n^tab", "\n\n^tab"]) {
      const source = table + after;
      expect(blockAt(source, 0)).toMatchObject({ kind: "table", start: 0, end: table.length });
    }
  });

  it("in a quote, ends where a nested quote starts", () => {
    const quoted = "> | a |\n> |---|";
    for (const after of ["\n> > | 1 |", "\n>\n> more"]) {
      const source = quoted + after;
      expect(blockAt(source, 0)).toMatchObject({ kind: "table", start: 2, end: quoted.length });
    }
  });

  it("takes a line without pipes as a row, as GFM does", () => {
    expect(at("| a |\n|---|\nmore‸")?.text).toBe("| a |\n|---|\nmore");
  });

  it.each([
    ["in a quote", "> | a |\n> |---|\n> | 1 |", "> "],
    ["in a callout", "> [!note] Title\n> | a |\n> |---|", "> "],
    ["in a nested quote", "> > | a |\n> > |---|", "> > "],
    ["in a list item", "- item\n\n  | a |\n  |---|\n  | 1 |", "  "],
  ])("%s, without the lines' shared prefix", (_, source, prefix) => {
    const block = blockAt(source, source.length);
    expect(block).toMatchObject({ kind: "table", prefix });
    expect(blockText(source, block!).split("\n").every((l) => l.startsWith("|"))).toBe(true);
    expect(withPrefix(blockText(source, block!), prefix)).toBe(source.slice(block!.start, block!.end));
  });

  it("keeps a CRLF line's \\r inside, not after the last line", () => {
    const source = "| a |\r\n|---|\r\n| 1 |\r\n";
    expect(blockAt(source, 0)).toMatchObject({ start: 0, end: source.length - 2 });
  });

  it.each([
    ["a delimiter row of another width (a heading)", "a | b\n---"],
    ["a delimiter row lazily outside the quote", "> | a |\n|---|"],
    ["a table on a list item's line", "- a | b\n  --|--"],
    ["indented code", "    | a |\n    |---|"],
    ["fenced code", "```\n| a |\n|---|\n```"],
    ["a $$ block", "$$\na | b\n--|--\n$$"],
    ["a comment", "%%\n| a |\n|---|\n%%"],
    ["the front matter", "---\na | b\n--- | ---\n---\ntext"],
  ])("none in %s", (_, source) => {
    for (let caret = 0; caret <= source.length; caret++) expect(blocksAt(source, caret).filter((b) => b.kind === "table")).toEqual([]);
  });

  it("none for a table a comment reaches into", () => {
    expect(blockAt("| a %%x%% |\n|---|", 0)).toBeNull();
  });
});

describe("blockAt finds formulas", () => {
  it.each([
    ["inline", "see ‸$x^2$ here", "math-inline", "x^2"],
    ["inline, the caret after its closing $", "see $x^2$‸ here", "math-inline", "x^2"],
    ["inline $$ within text", "see $$‸x$$ here", "math-inline", "x"],
    ["$$ alone in its paragraph, a display", "$$x‸$$", "math-block", "x"],
    ["$$ alone in a quote's paragraph", "> $$x‸$$", "math-block", "x"],
    ["a fenced block", "$$\na \\\\\nb‸\n$$", "math-block", "a \\\\\nb"],
    ["a fenced block, the caret on its fence", "‸$$\nx\n$$", "math-block", "x"],
    ["a fenced block with text after its opening fence", "$$ note\nx‸\n$$", "math-block", "x"],
    ["\\[ … \\] on lines of their own", "\\[\nx‸\n\\]", "math-block", "x"],
    ["a block in a quote", "> $$\n> a‸\n> b\n> $$", "math-block", "a\nb"],
    ["a block in a list item", "- item\n\n  $$\n  x‸\n  $$", "math-block", "x"],
    ["inline over two lines of a quote", "> $a‸\n> b$", "math-inline", "a\nb"],
    ["inline in a table cell", "| $x‸$ |\n|---|", "math-inline", "x"],
  ])("%s", (_, marked, kind, text) => {
    expect(at(marked)).toMatchObject({ kind, text });
  });

  it("a formula in a table is in both, the formula innermost", () => {
    const source = "| $x$ |\n|---|";
    expect(blocksAt(source, 3).map((b) => b.kind)).toEqual(["table", "math-inline"]);
    expect(blocksAt(source, 10).map((b) => b.kind)).toEqual(["table"]);
  });

  it.each([
    ["amounts", "costs $5 and ‸$10"],
    ["code", "`$x‸$`"],
    ["fenced code", "```\n$x‸$\n```"],
    ["a comment", "%% $x‸$ %%"],
    ["the front matter", "---\na: $x‸$\n---\ntext"],
    ["an empty block", "$$\n‸$$"],
    ["text between two formulas", "$x$ a‸nd $y$"],
    ["lines that don't share a prefix", "> $a‸\n> > b$"],
  ])("none in %s", (_, marked) => {
    expect(at(marked)).toBeNull();
  });

  it("none for a selection that reaches out of the formula", () => {
    expect(blockAt("$x$ and $y$", 1, 2)?.kind).toBe("math-inline");
    expect(blockAt("$x$ and $y$", 1, 9)).toBeNull();
  });
});

describe("blockAt finds python blocks", () => {
  it.each([
    ["the code between the fences", "```python\nx = 1‸\ny = 2\n```", "x = 1\ny = 2", ""],
    ["the caret on a fence", "‸```python\nx\n```", "x", ""],
    ["the caret on the closing fence", "```python\nx\n```‸", "x", ""],
    ["py, and an info string with more", '~~~py title="Sum"\nx‸\n~~~', "x", ""],
    ["a block in a quote", "> ```python\n> if x:‸\n>     y()\n> ```", "if x:\n    y()", "> "],
    ["a block in a list item", "- item\n\n  ```python\n  x‸\n  ```", "x", "  "],
    ["a REPL transcript, its prompts code", "```python\n>>> x = 1‸\n>>> x\n```", ">>> x = 1\n>>> x", ""],
    ["code lines starting with > among others", "```python\nx = 1‸\n> y\n```", "x = 1\n> y", ""],
    ["code indented as a whole, its indentation kept", "```python\n    x‸\n    y\n```", "    x\n    y", ""],
    ["a quote's code indented past the quote marker", "> ```python\n>     x‸\n>     y\n> ```", "    x\n    y", "> "],
    ["a blank line in a quote without its space", "> ```python\n> x‸\n>\n> y\n> ```", "x\n\ny", "> "],
  ])("%s", (_, marked, text, prefix) => {
    expect(at(marked)).toEqual({ kind: "python", text, prefix });
  });

  it("starts after the opening fence's line and ends before the closing fence's", () => {
    const source = "Before\n\n```python\nx = 1\n```\n\nAfter";
    expect(blockAt(source, 20)).toEqual({ kind: "python", start: 18, end: 23, prefix: "" });
  });

  it.each([
    ["another language", "```js\nx‸\n```"],
    ["a fence without a language", "```\nx‸\n```"],
    ["an empty block", "```python\n‸```"],
    ["a block without its closing fence", "```python\nx‸\n"],
    ["a block its quote ends", "> ```python\n> x‸\n\nafter"],
    ["text after the block", "```python\nx\n```\na‸fter"],
    ["a comment", "%%\n```python\nx‸\n```\n%%"],
    ["a quote's lines that don't share a prefix", "> ```python\n> x‸\n>y\n> ```"],
  ])("none for %s", (_, marked) => {
    expect(at(marked)).toBeNull();
  });
});

type MathNode = { type: string; value?: string; position?: { start: { offset?: number }; end: { offset?: number } }; children?: MathNode[] };

/** The maths remark finds in `source`, as Read mode runs it: prepared, with the dollars restored and `$$x$$` alone a display. */
function rendered(source: string) {
  const found: { kind: Block["kind"]; at: number; end: number; value: string }[] = [];
  const collect = () => (tree: MathNode) => {
    const visit = (node: MathNode) => {
      if (node.type === "inlineMath" || node.type === "math")
        found.push({ kind: node.type === "math" ? "math-block" : "math-inline", at: node.position!.start.offset!, end: node.position!.end.offset!, value: node.value ?? "" });
      node.children?.forEach(visit);
    };
    visit(tree);
  };
  const plugins = [remarkGfm, remarkMath, [remarkRestoreDollars, { original: source }], remarkDisplayParagraph, collect];
  renderToStaticMarkup(createElement(ReactMarkdown, { remarkPlugins: plugins as never }, prepareMath(source).source));
  return found;
}

const more = ["$$\na\n\nb\n$$", "> $$x$$", "- $$x$$", "a $x$ b $$y$$ c", "| $x$ | $y$ |\n|---|---|", "$a\nb$ and $c$", "> $a\n> b$", "$$\n$$ x", "$$ meta\nx\n$$"];

describe("blockAt agrees with the renderer", () => {
  it.each([...mathCases.map(([input]) => input), ...more])("%j", (source) => {
    const maths = rendered(source);
    for (const node of maths) {
      // An empty block offers nothing to edit: Insert formula writes a new one.
      if (node.kind === "math-block" && node.value === "") continue;
      const block = blocksAt(source, node.at).find((b) => b.kind !== "table");
      expect(block?.kind).toBe(node.kind);
      expect(blockText(source, block!)).toBe(node.value);
    }
    for (let caret = 0; caret <= source.length; caret++) {
      if (blocksAt(source, caret).some((b) => b.kind !== "table")) expect(maths.some((m) => m.at <= caret && caret <= m.end)).toBe(true);
    }
  });
});
