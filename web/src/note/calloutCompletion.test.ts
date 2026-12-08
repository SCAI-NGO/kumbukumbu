// SPDX-License-Identifier: AGPL-3.0-or-later
import { beforeEach, describe, expect, it } from "vitest";
import { calloutQuery, completeCallout, rankCallouts, recentCallouts, rememberCallout } from "./calloutCompletion";

describe("calloutQuery", () => {
  it("finds a [! after the quote marks that open the line", () => {
    expect(calloutQuery("> [!", 4)).toEqual({ start: 4, query: "" });
    expect(calloutQuery("> [!qu", 6)).toEqual({ start: 4, query: "qu" });
    expect(calloutQuery("text\n>[!no", 10)).toEqual({ start: 8, query: "no" });
    // Nested quotes and indented ones.
    expect(calloutQuery("> > [!ti", 8)).toEqual({ start: 6, query: "ti" });
    expect(calloutQuery("  > [!", 6)).toEqual({ start: 6, query: "" });
  });

  it("ignores a [! elsewhere on the line, a closed type, a line without >, and code", () => {
    expect(calloutQuery("> text [!no", 11)).toBeNull();
    expect(calloutQuery("> [!note]", 9)).toBeNull();
    expect(calloutQuery("> [!note] Ti", 12)).toBeNull();
    expect(calloutQuery("[!no", 4)).toBeNull();
    expect(calloutQuery("```\n> [!no", 10)).toBeNull();
    expect(calloutQuery("> [!no te", 9)).toBeNull();
  });

  it("follows the caret, not the line's end", () => {
    expect(calloutQuery("> [!question]", 6)).toEqual({ start: 4, query: "qu" });
  });
});

describe("rankCallouts", () => {
  const types = (query: string, recent: string[] = []) => rankCallouts(query, recent).map((c) => c.type);

  it("offers every type in Obsidian's order and then comment, the recently used first", () => {
    expect(types("")).toEqual(["note", "abstract", "info", "todo", "tip", "success", "question", "warning", "failure", "danger", "bug", "example", "quote", "comment"]);
    expect(types("", ["question", "bug"]).slice(0, 3)).toEqual(["question", "bug", "note"]);
  });

  it("finds a type by its name or an alias, by its start before anywhere in it, and fuzzily", () => {
    expect(types("qu")).toEqual(["question", "quote"]);
    expect(types("faq")).toEqual(["question"]);
    expect(rankCallouts("faq", [])[0].alias).toBe("faq");
    // tldr is abstract's alias; "dr" is inside it.
    expect(types("tl")).toEqual(["abstract"]);
    // Letters in order from a name's start: q…s…t.
    expect(types("qst")).toEqual(["question"]);
    // A start of a name before a match inside one: "in" starts info, and is inside hint (tip), warning and missing (failure).
    expect(types("in")).toEqual(["info", "tip", "warning", "failure"]);
  });

  it("puts the recently used first among equally good matches", () => {
    expect(types("qu", ["quote"])).toEqual(["quote", "question"]);
  });

  it("finds nothing for what no type holds", () => {
    expect(types("zzz")).toEqual([]);
  });
});

describe("completeCallout", () => {
  it("writes the type, its closing bracket and a space for the title", () => {
    expect(completeCallout("> [!qu", 6, { start: 4, query: "qu" }, "question")).toEqual({ start: 4, end: 6, text: "question] ", selStart: 14, selEnd: 14 });
  });

  it("replaces the rest of a type already there, keeps its bracket and title, and puts the caret at the title", () => {
    const value = "> [!quote] Title";
    expect(completeCallout(value, 6, { start: 4, query: "qu" }, "question")).toEqual({ start: 4, end: 10, text: "question]", selStart: 14, selEnd: 14 });
  });
});

describe("the recently used types", () => {
  beforeEach(() => localStorage.clear());

  it("are kept on the device, newest first, five at most", () => {
    for (const type of ["note", "tip", "bug", "info", "todo", "question", "tip"]) rememberCallout(type);
    expect(recentCallouts()).toEqual(["tip", "question", "todo", "info", "bug"]);
  });

  it("are none where storage holds something else", () => {
    localStorage.setItem("kumbu.recentCallouts", "{oops");
    expect(recentCallouts()).toEqual([]);
  });
});
