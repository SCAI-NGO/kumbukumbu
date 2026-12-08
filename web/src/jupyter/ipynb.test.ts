// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { NotebookError, notebookToNote, noteToNotebook } from "./ipynb";

const png = (...bytes: number[]) => btoa(String.fromCharCode(0x89, 0x50, 0x4e, 0x47, ...bytes));
const nb = (cells: unknown[], metadata: unknown = { kernelspec: { name: "python3", language: "python" } }) => JSON.stringify({ nbformat: 4, nbformat_minor: 5, metadata, cells });
const md = (source: string | string[]) => ({ cell_type: "markdown", metadata: {}, source });
const code = (source: string | string[], outputs: unknown[] = []) => ({ cell_type: "code", metadata: {}, execution_count: 1, source, outputs });

describe("notebookToNote", () => {
  it("Markdown cells as text, code cells as python blocks", () => {
    const { markdown, files } = notebookToNote(nb([md(["# Runs\n", "First look."]), code(["import pandas as pd\n", "x = 1"])]), "Runs");
    expect(markdown).toBe("# Runs\nFirst look.\n\n```python\nimport pandas as pd\nx = 1\n```\n");
    expect(files).toEqual([]);
  });

  it("outputs as kept output: streams and values in the fence, ended by the marker", () => {
    const { markdown } = notebookToNote(
      nb([
        code("print('hi')\n2", [
          { output_type: "stream", name: "stdout", text: ["hi\n"] },
          { output_type: "execute_result", execution_count: 1, metadata: {}, data: { "text/plain": ["2"] } },
        ]),
      ]),
      "N",
    );
    expect(markdown).toBe("```python\nprint('hi')\n2\n```\n\n```output\nhi\n2\n```\n\n<!-- end of output -->\n");
  });

  it("an error's traceback without its terminal colours", () => {
    const { markdown } = notebookToNote(nb([code("1/0", [{ output_type: "error", ename: "ZeroDivisionError", evalue: "division by zero", traceback: ["\u001b[0;31mZeroDivisionError\u001b[0m: division by zero"] }])]), "N");
    expect(markdown).toContain("```output\nZeroDivisionError: division by zero\n```");
  });

  it("figures as PNG files next to the note, named as Keep output names them", () => {
    const { markdown, files } = notebookToNote(
      nb([code("plot()", [{ output_type: "display_data", metadata: {}, data: { "image/png": png(1, 2), "text/plain": ["<Figure size 640x480 with 1 Axes>"] } }]), code("plot()", [{ output_type: "display_data", metadata: {}, data: { "image/png": `${png(3)}\n` } }])]),
      "My runs",
    );
    expect(files.map((f) => f.name)).toEqual(["My runs-output-1-1.png", "My runs-output-2-1.png"]);
    expect([...files[1]!.bytes]).toEqual([0x89, 0x50, 0x4e, 0x47, 3]);
    expect(markdown).toContain("![Figure 1](My%20runs-output-1-1.png)\n\n<!-- end of output -->");
    expect(markdown).not.toContain("<Figure size");
  });

  it("a JPEG figure keeps its format", () => {
    const { files } = notebookToNote(nb([code("x", [{ output_type: "display_data", metadata: {}, data: { "image/jpeg": btoa("\xff\xd8\xff") } }])]), "N");
    expect(files.map((f) => f.name)).toEqual(["N-output-1-1.jpg"]);
  });

  it("a pandas table as a Markdown table, its HTML never written", () => {
    const html =
      '<div><style scoped>td{}</style><table border="1" class="dataframe"><thead><tr style="text-align: right;"><th></th><th>T [°C]</th><th>ok</th></tr></thead><tbody><tr><th>0</th><td>689.5</td><td>True</td></tr><tr><th>1</th><td>550</td><td>a|b</td></tr></tbody></table></div>';
    const { markdown } = notebookToNote(nb([code("df", [{ output_type: "execute_result", execution_count: 1, metadata: {}, data: { "text/html": html, "text/plain": "   T  ok\n0  689.5" } }])]), "N");
    expect(markdown).toContain("|  | T \\[°C\\] | ok |\n| --- | --- | --- |\n| 0 | 689.5 | True |\n| 1 | 550 | a\\|b |");
    expect(markdown).not.toContain("<table");
    expect(markdown).not.toContain("689.5\n```");
  });

  it("HTML that isn't one table falls back to its plain text, never HTML", () => {
    const { markdown } = notebookToNote(nb([code("x", [{ output_type: "display_data", metadata: {}, data: { "text/html": "<b>bold</b><script>x()</script>", "text/plain": "plain" } }])]), "N");
    expect(markdown).toContain("```output\nplain\n```");
    expect(markdown).not.toContain("<b>");
  });

  it("an output with nothing it can keep is left out", () => {
    const { markdown } = notebookToNote(nb([code("w", [{ output_type: "display_data", metadata: {}, data: { "application/vnd.jupyter.widget-view+json": {} } }])]), "N");
    expect(markdown).toBe("```python\nw\n```\n");
  });

  it("a fence longer than any backtick run in the code", () => {
    const { markdown } = notebookToNote(nb([code('s = """\n```\n"""')]), "N");
    expect(markdown).toBe('````python\ns = """\n```\n"""\n````\n');
  });

  it("an empty code cell is left out", () => {
    expect(notebookToNote(nb([md("a"), code(""), md("b")]), "N").markdown).toBe("a\n\nb\n");
  });

  it("a raw cell as a raw block; a leading one with front matter as the note's front matter", () => {
    const { markdown } = notebookToNote(nb([{ cell_type: "raw", metadata: {}, source: "---\ntitle: Runs\n---" }, { cell_type: "raw", metadata: {}, source: "\\begin{x}" }]), "N");
    expect(markdown).toBe("---\ntitle: Runs\n---\n\n```raw\n\\begin{x}\n```\n");
  });

  it("a Markdown cell's attachment as a file next to the note, its link rewritten", () => {
    const { markdown, files } = notebookToNote(nb([{ cell_type: "markdown", metadata: {}, source: "![s](attachment:shot 1.png)", attachments: { "shot 1.png": { "image/png": png(9) } } }]), "Lab");
    expect(files.map((f) => f.name)).toEqual(["Lab-attachment-1-shot_1.png"]);
    expect(markdown).toBe("![s](Lab-attachment-1-shot_1.png)\n");
  });

  it("another kernel's code keeps its language", () => {
    const { markdown } = notebookToNote(nb([code("1 + 1", [{ output_type: "stream", name: "stdout", text: "2" }])], { kernelspec: { name: "ir", language: "R" } }), "N");
    expect(markdown).toBe("```r\n1 + 1\n```\n\n```output\n2\n```\n\n<!-- end of output -->\n");
  });

  it("refuses what isn't a notebook it can read", () => {
    expect(() => notebookToNote("{", "N")).toThrow(NotebookError);
    expect(() => notebookToNote('{"cells": 3}', "N")).toThrow(expect.objectContaining({ reason: "notNotebook" }));
    expect(() => notebookToNote(JSON.stringify({ nbformat: 3, worksheets: [] }), "N")).toThrow(expect.objectContaining({ reason: "version" }));
  });

  it("ignores cells of an unknown type and sources that aren't text", () => {
    expect(notebookToNote(nb([{ cell_type: "widget", source: "x" }, { cell_type: "code", source: 42 }, md("ok")]), "N").markdown).toBe("ok\n");
  });
});

const empty = async () => null;

describe("noteToNotebook", () => {
  const parse = async (note: string, read: (name: string) => Promise<Uint8Array | null> = empty) => JSON.parse(await noteToNotebook(note, read));

  it("a notebook of nbformat 4.5 with Python's kernel", async () => {
    const book = await parse("Hello");
    expect(book).toMatchObject({ nbformat: 4, nbformat_minor: 5, metadata: { kernelspec: { name: "python3", language: "python" }, language_info: { name: "python" } } });
    expect(book.cells).toEqual([{ cell_type: "markdown", id: "cell-1", metadata: {}, source: ["Hello"] }]);
  });

  it("text between python blocks as Markdown cells, the blocks as code cells", async () => {
    const { cells } = await parse("# Runs\n\nIntro.\n\n```python\nx = 1\ny = 2\n```\n\nAfter.\n\n```py\nz\n```\n");
    expect(cells.map((c: { cell_type: string; source: string[] }) => [c.cell_type, c.source.join("")])).toEqual([
      ["markdown", "# Runs\n\nIntro."],
      ["code", "x = 1\ny = 2"],
      ["markdown", "After."],
      ["code", "z"],
    ]);
    expect(cells[1]).toMatchObject({ execution_count: null, outputs: [] });
  });

  it("another fence stays in the Markdown", async () => {
    const { cells } = await parse("a\n\n```js\nlet x\n```\n");
    expect(cells).toHaveLength(1);
    expect(cells[0].source.join("")).toBe("a\n\n```js\nlet x\n```");
  });

  it("front matter and raw blocks as raw cells", async () => {
    const { cells } = await parse("---\ntitle: T\n---\n# H\n\n```raw\n\\x\n```\n");
    expect(cells.map((c: { cell_type: string; source: string[] }) => [c.cell_type, c.source.join("")])).toEqual([
      ["raw", "---\ntitle: T\n---"],
      ["markdown", "# H"],
      ["raw", "\\x"],
    ]);
  });

  it("kept output as the code cell's outputs: text, tables, figures read from next to the note", async () => {
    const note = "```python\nplot()\n```\n\n```output\nhi\n```\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n![Figure 1](Runs-output-1-1.png)\n\n<!-- end of output, ran 2026-12-06T23:05:41Z -->\n\nAfter.";
    const asked: string[] = [];
    const { cells } = await parse(note, async (name) => (asked.push(name), new Uint8Array([1, 2, 3])));
    expect(asked).toEqual(["Runs-output-1-1.png"]);
    expect(cells[0].outputs).toEqual([
      { output_type: "stream", name: "stdout", text: ["hi\n"] },
      { output_type: "display_data", metadata: {}, data: { "text/markdown": ["| a | b |\n", "| --- | --- |\n", "| 1 | 2 |"] } },
      { output_type: "display_data", metadata: {}, data: { "image/png": "AQID", "text/plain": ["Figure 1"] } },
    ]);
    expect(cells[1].source.join("")).toBe("After.");
  });

  it("a kept chart: its table as the output, its block id, chart block and embed left out; the marker's provenance read past", async () => {
    const note = "```python output\nkumbu.chart(df)\n```\n\n```output\n```\n\n| t | T |\n| --- | --- |\n| 0 | 1 |\n\n^chart-1\n\n<!-- kumbu:chart\ntype: line\n-->\n![[Runs#^chart-1]]\n\n<!-- end of output, ran 2026-12-08T00:00:00Z, code 0123456789abcdef, with python 3.14 -->\n\nAfter.";
    const { cells } = await parse(note);
    expect(cells[0].source.join("")).toBe("kumbu.chart(df)");
    expect(cells[0].outputs).toEqual([{ output_type: "display_data", metadata: {}, data: { "text/markdown": ["| t | T |\n", "| --- | --- |\n", "| 0 | 1 |"] } }]);
    expect(cells.map((c: { cell_type: string }) => c.cell_type)).toEqual(["code", "markdown"]);
  });

  it("a figure that can't be read, or that leaves the folder, is left out", async () => {
    const note = "```python\nx\n```\n\n```output\n```\n\n![a](../secret.png)\n![b](gone.png)\n![c](https://example.com/x.png)\n\n<!-- end of output -->";
    const asked: string[] = [];
    const { cells } = await parse(note, async (name) => (asked.push(name), null));
    expect(asked).toEqual(["gone.png"]);
    expect(cells[0].outputs).toEqual([]);
  });

  it("round trip: what it exports imports as the same note", async () => {
    const note = "# Runs\n\n```python\nprint(1)\n```\n\n```output\n1\n```\n\n<!-- end of output -->\n\nDone.\n";
    const book = await noteToNotebook(note, empty);
    expect(notebookToNote(book, "Runs").markdown).toBe(note);
  });
});
