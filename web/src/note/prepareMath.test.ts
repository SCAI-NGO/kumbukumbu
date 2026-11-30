// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { prepareMath } from "./prepareMath";
import { hidden, mathCases } from "./prepareMath.cases";

describe("prepareMath", () => {
  it.each(mathCases)("%j", (input, source, maths) => {
    const prepared = prepareMath(input);
    expect(prepared).toEqual({ source, maths });
    expect(prepared.source).toHaveLength(input.length);
    expect(prepared.source.split("\n")).toHaveLength(input.split("\n").length);
  });

  it("leaves a source alone that already holds the placeholder, without maths", () => {
    expect(prepareMath(`a${hidden} $x$`)).toEqual({ source: `a${hidden} $x$`, maths: false });
  });

  it("returns a source without $ or \\[ as it is", () => {
    expect(prepareMath("plain [[link]] #tag")).toEqual({ source: "plain [[link]] #tag", maths: false });
  });

  describe("takes time in proportion to the note", () => {
    const quick = (source: string) => {
      const started = performance.now();
      const prepared = prepareMath(source);
      expect(performance.now() - started).toBeLessThan(1500);
      expect(prepared.source).toHaveLength(source.length);
    };
    it("a long table of amounts", () => quick("| a | b |\n|---|---|\n" + "| $5 | $6 |\n".repeat(8000)));
    it("long prose with links and amounts", () =>
      quick("Alice paid $5 for [seeds](/Home/Garden/seeds.md) and `code` <https://x/$1> then $x$ and $3 [[plan]] #veg ".repeat(4000)));
    it("many formulas in one paragraph", () => quick("$x$ and ".repeat(100000)));
    it("unclosed $$ fences on every line", () => quick("$$ x\n".repeat(70000)));
    it("unclosed code spans", () => quick("a ` b $5 ".repeat(40000)));
    it("a long run of spaces inside a line", () => {
      const started = performance.now();
      prepareMath(`$x$ a${" \t".repeat(50_000)}b`);
      expect(performance.now() - started).toBeLessThan(200);
    });
  });
});
