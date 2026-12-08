// SPDX-License-Identifier: AGPL-3.0-or-later
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { describe, expect, it, vi } from "vitest";
import type { PutResult } from "../upload/putFile";
import type { Frame } from "./columns";
import { endMarker, figureName, insertBelow, keepOutput, keptText, replaceOutput } from "./keepOutput";
import type { OutputItem } from "./PythonOutput";

const text = (t: string, stream: "stdout" | "stderr" | "value" = "value"): OutputItem => ({ kind: "text", stream, text: t });
const table = (frame: Frame, total = frame.columns[0]?.values.length ?? 0): OutputItem => ({ kind: "table", frame, total, totalColumns: frame.columns.length });
const figure = (alt: string): OutputItem => ({ kind: "figure", url: "blob:x", png: new Uint8Array([1, 2, 3]).buffer, alt });
const spent: Frame = {
  columns: [
    { name: "Day", kind: "number", values: [1, 2] },
    { name: "Spent", kind: "number", values: [400.5, 834] },
  ],
};

describe("keptText", () => {
  it("text, tables and figures in that order", () => {
    const items = [figure("Figure 1: Spent by Day"), table(spent), text("1234.5")];
    expect(keptText(items, ["Budget-output-1-1.png"])).toBe(
      ["```output", "1234.5", "```", "", "| Day | Spent |", "| --- | --- |", "| 1 | 400.5 |", "| 2 | 834 |", "", "![Figure 1: Spent by Day](Budget-output-1-1.png)", "", "<!-- end of output -->"].join("\n"),
    );
  });

  it("a fence longer than backticks in the output", () => {
    expect(keptText([text("a ``` b\n````\nc")], [])).toBe("`````output\na ``` b\n````\nc\n`````\n\n<!-- end of output -->");
  });

  it("table cells escape pipes and flatten line breaks", () => {
    const frame: Frame = { columns: [{ name: "a|b", kind: "text", values: ["x|y", "one\ntwo", null, "p\r\nq"] }] };
    expect(keptText([table(frame)], [])).toContain("| a\\|b |\n| --- |\n| x\\|y |\n| one two |\n|  |\n| p q |");
  });

  it("a named index is a column of its own", () => {
    const frame: Frame = { index: "Day", columns: [{ name: "Day", kind: "text", values: ["Mon"] }, { name: "n", kind: "number", values: [1] }] };
    expect(keptText([table(frame)], [])).toContain("| Day | n |\n| --- | --- |\n| Mon | 1 |");
  });

  it("an error's traceback is output text, in order with the rest of the text", () => {
    expect(keptText([text("a\n", "stdout"), { kind: "error", traceback: "Traceback\nValueError: x\n" }], [])).toBe("```output\na\nTraceback\nValueError: x\n```\n\n<!-- end of output -->");
  });

  it("a figure's alt text keeps its brackets and the name its spaces from breaking the link", () => {
    expect(keptText([figure("Figure 1: a [b]\nc")], ["My Budget-output-1-1.png"])).toBe("```output\n```\n\n![Figure 1: a \\[b\\] c](My%20Budget-output-1-1.png)\n\n<!-- end of output -->");
  });

  it("an empty output is empty", () => {
    expect(keptText([], [])).toBe("");
  });

  it("names the run's time in the marker, to the second, in UTC", () => {
    expect(keptText([text("1")], [], new Date("2026-12-06T23:05:41.123Z"))).toBe("```output\n1\n```\n\n<!-- end of output, ran 2026-12-06T23:05:41Z -->");
  });
});

describe("endMarker", () => {
  it("reads the marker with and without the run's time", () => {
    expect(endMarker("<!-- end of output -->")).toEqual({ ran: null, code: null, with: [], read: [] });
    expect(endMarker("  <!-- end of output, ran 2026-12-06T23:05:41Z -->  ")).toEqual({ ran: "2026-12-06T23:05:41Z", code: null, with: [], read: [] });
    expect(endMarker("<!-- end of output, ran yesterday -->")).toBeNull();
    expect(endMarker("<!-- end of output --> and more")).toBeNull();
    expect(endMarker("text")).toBeNull();
  });

  it("reads the code's hash, what made the output and what it read (ADR 0105)", () => {
    expect(endMarker(`<!-- end of output, ran 2026-12-07T21:04:11Z, code 3f9a1c2e7b4d5a60, with Python 3.14.2 numpy 2.4.6, read /Work/runs.csv@v1 query:/Work/Q.base this -->`)).toEqual({
      ran: "2026-12-07T21:04:11Z",
      code: "3f9a1c2e7b4d5a60",
      with: [
        ["Python", "3.14.2"],
        ["numpy", "2.4.6"],
      ],
      read: [
        { kind: "read", path: "/Work/runs.csv", version: "v1" },
        { kind: "query", path: "/Work/Q.base" },
        { kind: "this", ref: null, hash: null },
      ],
    });
    // Each field may be left out; their order is fixed.
    expect(endMarker("<!-- end of output, ran 2026-12-07T21:04:11Z, read /W/a.md@v -->")?.read).toEqual([{ kind: "read", path: "/W/a.md", version: "v" }]);
    expect(endMarker("<!-- end of output, read /W/a.md@v, code 3f9a1c2e7b4d5a60 -->")).toBeNull();
    expect(endMarker("<!-- end of output, code 3f9a -->")).toBeNull();
  });
});

describe("keptText with what made the run", () => {
  it("writes the code's hash, the stack and the sources into the marker, each left out when empty", () => {
    const about = { code: "3f9a1c2e7b4d5a60", with: [["Python", "3.14.2"], ["numpy", "2.4.6"]] as [string, string][], read: [{ kind: "read" as const, path: "/Work/Lab notes.md", version: "v1" }] };
    expect(keptText([text("1")], [], new Date("2026-12-07T21:04:11Z"), undefined, about)).toBe(
      "```output\n1\n```\n\n<!-- end of output, ran 2026-12-07T21:04:11Z, code 3f9a1c2e7b4d5a60, with Python 3.14.2 numpy 2.4.6, read /Work/Lab%20notes.md@v1 -->",
    );
    expect(keptText([text("1")], [], undefined, undefined, { ...about, with: [], read: [] })).toBe("```output\n1\n```\n\n<!-- end of output, code 3f9a1c2e7b4d5a60 -->");
  });

  it("reads back what it wrote", () => {
    const about = { code: "3f9a1c2e7b4d5a60", with: [["Pyodide", "314.0.8"]] as [string, string][], read: [{ kind: "this" as const, ref: "^runs", hash: "0123456789abcdef" }] };
    const line = keptText([text("1")], [], new Date("2026-12-07T21:04:11Z"), undefined, about).split("\n").at(-1)!;
    expect(endMarker(line)).toEqual({ ran: "2026-12-07T21:04:11Z", ...about });
  });

  it("a second keep replaces an output whose marker says what made it", () => {
    const about = { code: "3f9a1c2e7b4d5a60", with: [] as [string, string][], read: [{ kind: "query" as const, path: "/W/Q.base" }] };
    const note = "```python\n1\n```\n\nText\n";
    const once = replaceOutput(note, 15, keptText([text("1")], [], undefined, undefined, about));
    expect(replaceOutput(once, 15, keptText([text("2")], []))).toBe("```python\n1\n```\n\n```output\n2\n```\n\n<!-- end of output -->\n\nText\n");
  });
});

describe("figureName", () => {
  it("figure names", () => {
    expect(figureName("Budget", 1, 1)).toBe("Budget-output-1-1.png");
    expect(figureName("My Budget", 3, 12)).toBe("My Budget-output-3-12.png");
  });
});

const kept = "```output\n1\n```\n\n<!-- end of output -->";

describe("replaceOutput", () => {
  it("inserted after the block with a blank line", () => {
    const note = "# T\n\n```python\n1\n```\nNext paragraph\n";
    const end = note.indexOf("```\n", note.indexOf("```python") + 3) + 3;
    expect(replaceOutput(note, end, kept)).toBe(`# T\n\n\`\`\`python\n1\n\`\`\`\n\n${kept}\n\nNext paragraph\n`);
  });

  it("is inserted at the end of the note", () => {
    const note = "```python\n1\n```";
    expect(replaceOutput(note, note.length, kept)).toBe(`${note}\n\n${kept}\n`);
    expect(replaceOutput(`${note}\n`, note.length, kept)).toBe(`${note}\n\n${kept}\n`);
  });

  it("keeps the blank line already there", () => {
    const note = "```python\n1\n```\n\nText\n";
    expect(replaceOutput(note, 15, kept)).toBe(`\`\`\`python\n1\n\`\`\`\n\n${kept}\n\nText\n`);
  });

  it("a second keep replaces the first", () => {
    const first = "```python\n1\n```\n\n```output\n0\n```\n\n| a |\n| --- |\n| 1 |\n\n![Figure 1](Budget-output-1-1.png)\n\n<!-- end of output -->\n\nText\n";
    expect(replaceOutput(first, 15, kept)).toBe(`\`\`\`python\n1\n\`\`\`\n\n${kept}\n\nText\n`);
    const long = "```python\n1\n```\n\n````output\n```\n````\n\n<!-- end of output -->\n\nText\n";
    expect(replaceOutput(long, 15, kept)).toBe(`\`\`\`python\n1\n\`\`\`\n\n${kept}\n\nText\n`);
  });

  it("a user's table after the kept output survives a second keep", () => {
    const note = "```python\n1\n```\n\n```output\n0\n```\n\n| a |\n| --- |\n| 1 |\n\n<!-- end of output -->\n\n| mine |\n| --- |\n| x |\n\n![mine](m.png)\n";
    expect(replaceOutput(note, 15, kept)).toBe(`\`\`\`python\n1\n\`\`\`\n\n${kept}\n\n| mine |\n| --- |\n| x |\n\n![mine](m.png)\n`);
  });

  it("reads a long line after the output in linear time", () => {
    const block = "```python\n1\n```";
    const line = `![${"](".repeat(25_000)}`;
    const note = `${block}\n\n\`\`\`output\n0\n\`\`\`\n${line}\n`;
    const started = performance.now();
    const written = replaceOutput(note, block.length, kept);
    expect(performance.now() - started).toBeLessThan(200);
    expect(written).toBe(`${block}\n\n${kept}\n\n${line}\n`);
  });

  it("takes only image links a keep writes, as whole lines", () => {
    const before = "```python\n1\n```\n\n```output\n0\n```\n\n";
    const taken = (line: string) => !replaceOutput(`${before}${line}\n<!-- end of output -->\n`, 15, kept).includes(line);
    expect(["![a](b.png)", "  ![a](b.png) \t", "![](x)", "![a](b) and ![c](d)", "![a]()"].map(taken)).toEqual([true, true, true, true, true]);
    expect(["    ![a](b.png)", "![a](b.png) x", "![a]", "[a](b.png)", "![a](b.png\r)"].map(taken)).toEqual([false, false, false, false, false]);
  });

  it("a second keep replaces an output whose marker names its run's time", () => {
    const first = "```python\n1\n```\n\n```output\n0\n```\n\n<!-- end of output, ran 2026-12-06T23:05:41Z -->\n\nText\n";
    expect(replaceOutput(first, 15, kept)).toBe(`\`\`\`python\n1\n\`\`\`\n\n${kept}\n\nText\n`);
  });

  it("a kept output without its marker loses only the fence", () => {
    const note = "```python\n1\n```\n\n```output\n0\n```\n\n| mine |\n| --- |\n| x |\n";
    expect(replaceOutput(note, 15, kept)).toBe(`\`\`\`python\n1\n\`\`\`\n\n${kept}\n\n| mine |\n| --- |\n| x |\n`);
  });

  it("a marker further down, past the person's own text, is not reached", () => {
    const note = "```python\n1\n```\n\n```output\n0\n```\n\nMy paragraph\n\n<!-- end of output -->\n";
    expect(replaceOutput(note, 15, kept)).toContain("My paragraph\n\n<!-- end of output -->\n");
  });

  it("a table of the user's right after the block, without output, is left alone", () => {
    const note = "```python\n1\n```\n\n| mine |\n| --- |\n| x |\n";
    expect(replaceOutput(note, 15, kept)).toBe(`\`\`\`python\n1\n\`\`\`\n\n${kept}\n\n| mine |\n| --- |\n| x |\n`);
  });

  it("a CRLF note: the first keep writes CRLF, the second replaces and the note stays all CRLF", () => {
    const note = "```python\r\n1\r\n```\r\n\r\nText\r\n";
    const once = replaceOutput(note, 17, kept);
    expect(once).toBe("```python\r\n1\r\n```\r\n\r\n```output\r\n1\r\n```\r\n\r\n<!-- end of output -->\r\n\r\nText\r\n");
    const twice = replaceOutput(once, 17, "```output\n2\n```\n\n<!-- end of output -->");
    expect(twice).toBe(once.replace("```output\r\n1\r\n", "```output\r\n2\r\n"));
    expect(twice.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
  });

  it("a block in a blockquote keeps its output in the quote, and a second keep replaces it there", () => {
    const note = "> ```python\n> 1\n> ```\n>\n> After\n\nOutside\n";
    const end = note.indexOf("> ```\n") + 5;
    const once = replaceOutput(note, end, kept);
    expect(once).toBe("> ```python\n> 1\n> ```\n>\n> ```output\n> 1\n> ```\n>\n> <!-- end of output -->\n>\n> After\n\nOutside\n");
    const twice = replaceOutput(once, end, "```output\n2\n```\n\n<!-- end of output -->");
    expect(twice).toBe(once.replace("> 1\n> ```\n>\n> <!--", "> 2\n> ```\n>\n> <!--"));
  });

  it("a marker-less output at the end of a quoted block, or followed by text outside its container, loses only its fence", () => {
    const fence = "> ```python\n> 1\n> ```\n>\n> ```output\n> 0\n> ```\n";
    const end = fence.indexOf("> ```\n") + 5;
    const wrote = "> ```python\n> 1\n> ```\n>\n> ```output\n> 1\n> ```\n>\n> <!-- end of output -->\n";
    expect(replaceOutput(fence, end, kept)).toBe(wrote);
    expect(replaceOutput(`${fence}Outside\n`, end, kept)).toBe(`${wrote}>\nOutside\n`);
    const list = "- ```python\n  1\n  ```\n\n  ```output\n  0\n  ```\n- next\n";
    const listEnd = list.indexOf("  ```\n") + 5;
    expect(replaceOutput(list, listEnd, kept)).toBe("- ```python\n  1\n  ```\n\n  ```output\n  1\n  ```\n\n  <!-- end of output -->\n\n- next\n");
  });

  it("a block in a list item keeps the item's indentation", () => {
    const note = "- ```python\n  1\n  ```\n- next\n";
    const end = note.indexOf("  ```\n") + 5;
    expect(replaceOutput(note, end, kept)).toBe("- ```python\n  1\n  ```\n\n  ```output\n  1\n  ```\n\n  <!-- end of output -->\n- next\n".replace("-->\n- next", "-->\n\n- next"));
  });
});

describe("keepOutput", () => {
  const note = { content: "---\ntitle: Budget\n---\n\n```python\n1\n```\n\nText\n", version: "v1" };
  const end = note.content.indexOf("```\n", note.content.indexOf("```python") + 3) + 3;
  const fresh = () => {
    const calls: string[] = [];
    const putFile = vi.fn(async (_vault: string, path: string, _bytes: Uint8Array, version?: string): Promise<PutResult> => {
      calls.push(`put ${path}${version ? ` @${version}` : ""}`);
      return { kind: "created", state: { version: "f1" } as never };
    });
    const save = vi.fn(async (content: string, version: string) => {
      calls.push(`save @${version}`);
      return { saved: { content, version: "v2" } } as { saved: { content: string; version: string } } | { conflict: { content: string; version: string } };
    });
    return { calls, putFile, save };
  };

  it("an empty output writes nothing", async () => {
    const d = fresh();
    expect(await keepOutput([], { path: "/Work/Budget.md", block: 1, end, note, ...d })).toEqual({ kind: "empty" });
    expect(d.calls).toEqual([]);
  });

  it("figures are saved before the note, the note at its version", async () => {
    const d = fresh();
    const result = await keepOutput([text("1"), figure("Figure 1: A"), figure("Figure 2: B")], { path: "/Work/Budget.md", block: 2, end, note, ...d });
    expect(result).toEqual({ kind: "kept" });
    expect(d.calls).toEqual(["put Budget-output-2-1.png", "put Budget-output-2-2.png", "save @v1"]);
    expect(d.putFile).toHaveBeenCalledWith("Work", "Budget-output-2-1.png", expect.any(Uint8Array), undefined);
    const written = d.save.mock.calls[0]![0];
    expect(written).toContain("```python\n1\n```\n\n```output\n1\n```\n\n![Figure 1: A](Budget-output-2-1.png)\n![Figure 2: B](Budget-output-2-2.png)\n\n<!-- end of output -->\n\nText\n");
  });

  it("a figure file already there is replaced at its version", async () => {
    const d = fresh();
    d.putFile.mockImplementationOnce(async () => ({ kind: "conflict" as const, current: { version: "old" } as never }));
    await keepOutput([figure("F")], { path: "/Work/Sub/Budget.md", block: 1, end, note, ...d });
    expect(d.putFile.mock.calls.map((c) => [c[1], c[3]])).toEqual([
      ["Sub/Budget-output-1-1.png", undefined],
      ["Sub/Budget-output-1-1.png", "old"],
    ]);
  });

  it("a conflict is the app's: the note's newer version comes back, nothing is written on top", async () => {
    const d = fresh();
    d.save.mockResolvedValueOnce({ conflict: { content: "newer", version: "v9" } });
    expect(await keepOutput([text("1")], { path: "/Work/Budget.md", block: 1, end, note, ...d })).toEqual({ kind: "conflict" });
    expect(d.save).toHaveBeenCalledTimes(1);
  });

  it("a figure that can't be saved stops before the note is written", async () => {
    const d = fresh();
    d.putFile.mockRejectedValueOnce(new Error("too big"));
    await expect(keepOutput([figure("F")], { path: "/Work/Budget.md", block: 1, end, note, ...d })).rejects.toThrow("too big");
    expect(d.save).not.toHaveBeenCalled();
  });

  it("a second conflict on a figure file fails the keep as the app's conflict, before the note is written", async () => {
    const d = fresh();
    d.putFile.mockImplementation(async () => ({ kind: "conflict" as const, current: { version: "old" } as never }));
    expect(await keepOutput([figure("F")], { path: "/Work/Budget.md", block: 1, end, note, ...d })).toEqual({ kind: "conflict" });
    expect(d.save).not.toHaveBeenCalled();
  });
});

describe("inert text", () => {
  it("alt text can't close the image: a backslash is escaped too", () => {
    expect(keptText([figure("Figure 1: \\](https://evil.example/p.png)")], ["a.png"])).toContain("![Figure 1: \\\\\\](https://evil.example/p.png)](a.png)");
    expect(keptText([figure("ends with \\")], ["a.png"])).toContain("![ends with \\\\](a.png)");
  });

  it("cells and headers are text: images, links, embeds, tags and HTML come out inert", () => {
    const frame: Frame = { columns: [{ name: "[x](y)", kind: "text", values: ["![](https://x/y.png)", "[[Other note]]", "![[Other note]]", "#tag", "<b>hi</b>", "a_b *c* `d` ~e~ $f$ ==g== 50%", "trailing\\"] }] };
    const out = keptText([table(frame)], []);
    expect(out).toContain("| \\[x\\](y) |");
    for (const cellText of ["`![](https://x/y.png)`", "\\[\\[Other note\\]\\]", "\\!\\[\\[Other note\\]\\]", "\\#tag", "\\<b\\>hi\\</b\\>", "a\\_b \\*c\\* \\`d\\` \\~e\\~ \\$f\\$ \\=\\=g\\=\\= 50\\%", "trailing\\\\"]) expect(out).toContain(`| ${cellText} |`);
  });

  it("figure link names are safe in a link: # ? ( ) and spaces", () => {
    expect(keptText([figure("F")], ["Q3 #2 (a)?-output-1-1.png"])).toContain("](Q3%20%232%20%28a%29%3F-output-1-1.png)");
  });
});

describe("kept output carries what the reader saw (audit 0.8.0 D6)", () => {
  const hidden = "\u200b\u200c\u202e\u2066\u{E0041}\ufe0f\u3164\u001b\u00ad";

  it("no invisible or directional characters in text, cells, names or figure text", () => {
    const frame: Frame = { columns: [{ name: `n${hidden}`, kind: "text", values: [`c${hidden}`] }] };
    const out = keptText([text(`mean: 3.4${hidden}`), table(frame), figure(`Figure 1${hidden}`)], ["a.png"]);
    expect(out).toBe(["```output", "mean: 3.4", "```", "", "| n |", "| --- |", "| c |", "", "![Figure 1](a.png)", "", "<!-- end of output -->"].join("\n"));
  });

  it("no blanks at a line's end; a cell's runs of white space are one space", () => {
    expect(keptText([text("a  \t\nb \n\tc\t\n")], [])).toBe("```output\na\nb\n\tc\n```\n\n<!-- end of output -->");
    const frame: Frame = { columns: [{ name: " a  b ", kind: "text", values: ["  x \t y  "] }] };
    expect(keptText([table(frame)], [])).toContain("| a b |\n| --- |\n| x y |");
  });

  it("a lone carriage return or a line separator is a line end: inside a quote every line keeps the quote's prefix", () => {
    expect(keptText([text("ok\r[a link](https://outside.example/) #tagged\u2028end\r\n")], [])).toBe(
      "```output\nok\n[a link](https://outside.example/) #tagged\nend\n```\n\n<!-- end of output -->",
    );
    const note = "> ```python\n> print(1)\n> ```\n";
    const out = replaceOutput(note, note.indexOf("```\n", 5) + 3, keptText([text("ok\rlive")], []));
    expect(out.split("\n").filter((l) => l !== "").every((l) => l.startsWith(">"))).toBe(true);
  });

  it("a bare address in a cell or name is no link", () => {
    const frame: Frame = { columns: [{ name: "https://evil.example/", kind: "text", values: ["see www.evil.example", "me@evil.example", "[x](HTTP://evil.example/)", "ftp://e.example", "`a|b` www.x.example", 3.5] }] };
    const out = keptText([table(frame)], []);
    const html = renderToStaticMarkup(createElement(Markdown, { remarkPlugins: [remarkGfm] }, out));
    expect(html).toContain("<table>");
    expect(html).not.toContain("<a");
    expect(html).toContain("https://evil.example/");
    expect(html).toContain("me@evil.example");
    expect(html).toContain("<code>`a|b` www.x.example</code>");
    expect(out).toContain("| 3.5 |");
  });
});

describe("a chart's output kept (ADR 0113)", () => {
  const run: Frame = {
    columns: [
      { name: "time [s]", kind: "number", values: [0, 10, 20] },
      { name: "T_hot", kind: "number", values: [600, 690, 550] },
    ],
  };
  const chartItem = (frame: Frame, title = "Burner <!-- test --> run"): OutputItem => ({
    kind: "chart",
    frame,
    total: frame.columns[0]!.values.length,
    chart: { type: "xy", title, x: "time [s]", series: [["T_hot", ""]], lines: [{ label: "target", value: 690 }] },
  });

  it("writes the data as a table with a block id and a chart block naming it in this note", () => {
    const text = keptText([chartItem(run)], [], undefined, { target: "Lab/Burner", ids: ["abc123"] });
    expect(text).toContain("| time \\[s\\] | T\\_hot |");
    expect(text).toContain("\n\n^abc123\n\n<!-- kumbu:chart\ntype: xy\n");
    expect(text).toContain("\nlines:\n  target: 690\n-->\n![[Lab/Burner#^abc123]]\n\n<!-- end of output -->");
    // A title can't end the comment early.
    expect(text).toContain("\ntitle: Burner test run\n");
    expect(text).not.toContain("kumbu:table");
  });

  it("thins a long chart to at most 1,000 rows, and says so", () => {
    const n = 5000;
    const long: Frame = { columns: [{ name: "t", kind: "number", values: Array.from({ length: n }, (_, i) => i) }, { name: "T", kind: "number", values: Array.from({ length: n }, (_, i) => i % 7) }] };
    const item: OutputItem = { kind: "chart", frame: long, total: n, chart: { type: "xy", title: "", x: "t", series: [["T", ""]] } };
    const text = keptText([item], [], undefined, { target: "N", ids: ["id1"] });
    expect(text.split("\n").filter((l) => /^\| \d/.test(l)).length).toBeLessThanOrEqual(1000);
    expect(text).toContain("5,000");
  });

  it("is taken whole by a second keep, and framed as the block's output in Read mode", () => {
    const first = `\`\`\`python\n1\n\`\`\`\n\n${keptText([text("hi", "stdout"), chartItem(run)], [], undefined, { target: "N", ids: ["abc123"] })}\n\nText\n`;
    expect(replaceOutput(first, 15, kept)).toBe(`\`\`\`python\n1\n\`\`\`\n\n${kept}\n\nText\n`);
  });
});

describe("insertBelow", () => {
  it("puts text right below the block, or below its kept output", () => {
    const bare = "```python\n1\n```\nNext\n";
    expect(insertBelow(bare, 15, "| a |\n| --- |")).toBe("```python\n1\n```\n\n| a |\n| --- |\n\nNext\n");
    const withOutput = `\`\`\`python\n1\n\`\`\`\n\n${kept}\n\nNext\n`;
    expect(insertBelow(withOutput, 15, "| a |\n| --- |")).toBe(`\`\`\`python\n1\n\`\`\`\n\n${kept}\n\n| a |\n| --- |\n\nNext\n`);
  });

  it("stays in the block's quote", () => {
    const quoted = "> ```python\n> 1\n> ```\n> more\n";
    expect(insertBelow(quoted, quoted.indexOf("```\n> more") + 3, "| a |")).toBe("> ```python\n> 1\n> ```\n>\n> | a |\n>\n> more\n");
  });
});
