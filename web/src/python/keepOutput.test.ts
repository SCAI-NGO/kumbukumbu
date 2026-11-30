// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it, vi } from "vitest";
import type { PutResult } from "../upload/putFile";
import type { Frame } from "./columns";
import { figureName, keepOutput, keptText, replaceOutput } from "./keepOutput";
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
      ["```output", "1234.5", "```", "", "| Day | Spent |", "| --- | --- |", "| 1 | 400.5 |", "| 2 | 834 |", "", "![Figure 1: Spent by Day](Budget-output-1-1.png)"].join("\n"),
    );
  });

  it("a fence longer than backticks in the output", () => {
    expect(keptText([text("a ``` b\n````\nc")], [])).toBe("`````output\na ``` b\n````\nc\n`````");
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
    expect(keptText([text("a\n", "stdout"), { kind: "error", traceback: "Traceback\nValueError: x\n" }], [])).toBe("```output\na\nTraceback\nValueError: x\n```");
  });

  it("a figure's alt text keeps its brackets and the name its spaces from breaking the link", () => {
    expect(keptText([figure("Figure 1: a [b]\nc")], ["My Budget-output-1-1.png"])).toBe("```output\n```\n\n![Figure 1: a \\[b\\] c](My%20Budget-output-1-1.png)");
  });

  it("an empty output is empty", () => {
    expect(keptText([], [])).toBe("");
  });
});

describe("figureName", () => {
  it("figure names", () => {
    expect(figureName("Budget", 1, 1)).toBe("Budget-output-1-1.png");
    expect(figureName("My Budget", 3, 12)).toBe("My Budget-output-3-12.png");
  });
});

const kept = "```output\n1\n```";

describe("replaceOutput", () => {
  it("inserted after the block with a blank line", () => {
    const note = "# T\n\n```python\n1\n```\nNext paragraph\n";
    const end = note.indexOf("```\n", note.indexOf("```python") + 3) + 3;
    expect(replaceOutput(note, end, kept)).toBe("# T\n\n```python\n1\n```\n\n```output\n1\n```\n\nNext paragraph\n");
  });

  it("is inserted at the end of the note", () => {
    const note = "```python\n1\n```";
    expect(replaceOutput(note, note.length, kept)).toBe("```python\n1\n```\n\n```output\n1\n```\n");
    expect(replaceOutput(`${note}\n`, note.length, kept)).toBe("```python\n1\n```\n\n```output\n1\n```\n");
  });

  it("keeps the blank line already there", () => {
    const note = "```python\n1\n```\n\nText\n";
    expect(replaceOutput(note, 15, kept)).toBe("```python\n1\n```\n\n```output\n1\n```\n\nText\n");
  });

  it("a second keep replaces the first", () => {
    const first = "```python\n1\n```\n\n```output\n0\n```\n\n| a |\n| --- |\n| 1 |\n\n![Figure 1](Budget-output-1-1.png)\n\nText\n";
    const second = "```output\n2\n```\n\n| b |\n| --- |\n| 9 |";
    expect(replaceOutput(first, 15, second)).toBe("```python\n1\n```\n\n```output\n2\n```\n\n| b |\n| --- |\n| 9 |\n\nText\n");
    // And a third, with a longer fence in the first.
    const long = "```python\n1\n```\n\n````output\n```\n````\n\nText\n";
    expect(replaceOutput(long, 15, kept)).toBe("```python\n1\n```\n\n```output\n1\n```\n\nText\n");
  });

  it("stops at the next paragraph", () => {
    const note = "```python\n1\n```\n\n```output\n0\n```\n\n| a |\n| --- |\n| 1 |\nA paragraph\n\n| mine |\n| --- |\n| x |\n";
    const out = replaceOutput(note, 15, kept);
    expect(out).toBe("```python\n1\n```\n\n```output\n1\n```\n\nA paragraph\n\n| mine |\n| --- |\n| x |\n");
    // A table of the user's own that follows the paragraph is never taken.
    expect(out).toContain("| mine |");
  });

  it("a table of the user's right after the block, without output, is left alone", () => {
    const note = "```python\n1\n```\n\n| mine |\n| --- |\n| x |\n";
    expect(replaceOutput(note, 15, kept)).toBe("```python\n1\n```\n\n```output\n1\n```\n\n| mine |\n| --- |\n| x |\n");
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
    expect(written).toContain("```python\n1\n```\n\n```output\n1\n```\n\n![Figure 1: A](Budget-output-2-1.png)\n![Figure 2: B](Budget-output-2-2.png)\n\nText\n");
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
});
