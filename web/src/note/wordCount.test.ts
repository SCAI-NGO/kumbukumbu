// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { countText, proseOf, wordGoal } from "./wordCount";

describe("proseOf", () => {
  it("leaves out code, comments, link targets and Markdown's marks", () => {
    const body = [
      "# Plan",
      "Some **bold** and `inline code` here. %%a comment%%",
      "<!-- hidden -->",
      "```python",
      "print('not counted')",
      "```",
      "See [the road](https://example.org/x) and [[roadmap|the map]] and [[Other]].",
      "![[shot.png|300]]",
      "- [ ] a task",
      "> [!note] Title",
    ].join("\n");
    const prose = proseOf(body);
    expect(prose).not.toMatch(/inline code|comment|hidden|print|example\.org|shot|300|\[|\*|#|>/);
    expect(prose).toMatch(/Plan/);
    expect(prose).toMatch(/the road/);
    expect(prose).toMatch(/the map/);
    expect(prose).toMatch(/Other/);
    expect(prose).toMatch(/a task/);
    expect(prose).toMatch(/Title/);
  });
});

describe("countText", () => {
  it("counts words, characters and minutes", () => {
    expect(countText("One two, three.")).toEqual({ words: 3, characters: 15, minutes: 1 });
  });

  it("counts characters without line breaks", () => {
    expect(countText("ab\ncd").characters).toBe(4);
  });

  it("counts nothing in an empty note", () => {
    expect(countText("")).toEqual({ words: 0, characters: 0, minutes: 0 });
  });

  it("counts words in a script without spaces", () => {
    expect(countText("私は猫が好きです").words).toBeGreaterThan(1);
  });

  it("takes about 230 words a minute", () => {
    expect(countText(Array(460).fill("word").join(" ")).minutes).toBe(2);
    expect(countText(Array(461).fill("word").join(" ")).minutes).toBe(3);
  });

  it("counts a word with an apostrophe or a hyphen once", () => {
    expect(countText("don't well-known").words).toBe(2);
  });
});

describe("wordGoal", () => {
  it("reads a positive whole number", () => {
    expect(wordGoal("word-goal: 2000")).toBe(2000);
    expect(wordGoal('title: x\nword-goal: "500"')).toBe(500);
  });

  it("ignores anything else", () => {
    expect(wordGoal(null)).toBeNull();
    expect(wordGoal("word-goal: 0")).toBeNull();
    expect(wordGoal("word-goal: -3")).toBeNull();
    expect(wordGoal("word-goal: 2.5")).toBeNull();
    expect(wordGoal("word-goal: lots")).toBeNull();
    expect(wordGoal("other: 3")).toBeNull();
  });
});
