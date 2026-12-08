// SPDX-License-Identifier: AGPL-3.0-or-later
import { CompletionContext } from "@codemirror/autocomplete";
import { pythonLanguage } from "@codemirror/lang-python";
import { EditorState } from "@codemirror/state";
import { describe, expect, it, vi } from "vitest";
import { sessionCompletion } from "./completion";
import type { Completion, PythonSession } from "./session";

function context(doc: string, explicit = false) {
  const state = EditorState.create({ doc, extensions: [pythonLanguage] });
  return new CompletionContext(state, doc.length, explicit);
}

function session(answer: Completion[] | null) {
  return { inspect: vi.fn(async () => answer) } as unknown as PythonSession & { inspect: ReturnType<typeof vi.fn> };
}

describe("completion from the note's session", () => {
  it("asks with the text before the caret on its line, and completes the word", async () => {
    const s = session([{ label: "table", type: "function", detail: "(ref=0, note=None)" }]);
    const result = await sessionCompletion(() => s)(context("x = 1\ndf = await kumbu.ta"));
    expect(s.inspect).toHaveBeenCalledWith({ what: "complete", before: "df = await kumbu.ta" });
    expect(result).toMatchObject({ from: "x = 1\ndf = await kumbu.".length, options: [{ label: "table", type: "function", detail: "(ref=0, note=None)" }] });
  });

  it("completes a column's name from after the quote", async () => {
    const s = session([{ label: "T_hot [°C]", type: "constant", detail: "column" }]);
    const doc = 'df["T_h';
    const result = await sessionCompletion(() => s)(context(doc));
    expect(result?.from).toBe(doc.length - 3);
    expect(result?.validFor).toEqual(/^[^"']*$/);
  });

  it("asks nothing for an empty word unless asked, nor inside a comment", async () => {
    const s = session([]);
    expect(await sessionCompletion(() => s)(context("x = "))).toBeNull();
    expect(await sessionCompletion(() => s)(context("# kumbu.ta"))).toBeNull();
    expect(s.inspect).not.toHaveBeenCalled();
    await sessionCompletion(() => s)(context("x = ", true));
    expect(s.inspect).toHaveBeenCalledOnce();
  });

  it("falls back to Python's builtins without a session, or while it is busy", async () => {
    const none = await sessionCompletion(() => null)(context("pri"));
    expect(none?.options.some((o) => o.label === "print")).toBe(true);
    const busy = await sessionCompletion(() => session(null))(context("pri"));
    expect(busy?.options.some((o) => o.label === "print")).toBe(true);
    expect(await sessionCompletion(() => null)(context("kumbu."))).toBeNull();
  });
});
