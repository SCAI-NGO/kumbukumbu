// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { literalOf, paramsOf, withParam, writeParam } from "./params";

const code = [
  "import numpy as np",
  'shape = "sine"  # @param ["sine", "square", "saw"]',
  "frequency = 300 #@param {type:\"slider\", min:10, max:600, step:10}",
  "smooth = True  # @param {type:\"boolean\"}",
  "label = 'Run A'  # @param {type:\"string\"}",
  "gain = 1.5  # @param {type:\"number\"}",
  "count = 3  # @param {type:\"integer\"}",
  "when = \"2026-12-08\"  # @param {type:\"date\"}",
  "    nested = 1  # @param {type:\"number\"}",
  "plain = 4  # a comment",
].join("\n");

describe("Colab's form parameters (ADR 0141)", () => {
  it("reads a dropdown, a slider, a switch and fields, each with its line and value", () => {
    expect(paramsOf(code)).toEqual([
      { name: "shape", line: 1, control: { kind: "dropdown", options: ["sine", "square", "saw"] }, value: "sine" },
      { name: "frequency", line: 2, control: { kind: "slider", min: 10, max: 600, step: 10 }, value: 300 },
      { name: "smooth", line: 3, control: { kind: "boolean" }, value: true },
      { name: "label", line: 4, control: { kind: "string" }, value: "Run A" },
      { name: "gain", line: 5, control: { kind: "number" }, value: 1.5 },
      { name: "count", line: 6, control: { kind: "number", integer: true }, value: 3 },
    ]);
  });

  it("leaves out what isn't one of its forms: other types, indented lines, a value it can't read", () => {
    expect(paramsOf('x = foo()  # @param {type:"number"}\ny = 2 # @param {min: 1, max: 3}')).toEqual([]);
  });

  it("reads a dropdown of numbers and one with single quotes", () => {
    expect(paramsOf("n = 2  # @param [1, 2, 4]")[0].control).toEqual({ kind: "dropdown", options: [1, 2, 4] });
    expect(paramsOf("s = 'a'  # @param ['a', 'b']")[0].control).toEqual({ kind: "dropdown", options: ["a", "b"] });
  });

  it("writes a value as Python reads it, a string in the quotes it had", () => {
    expect(literalOf(true, "True")).toBe("True");
    expect(literalOf(450, "300")).toBe("450");
    expect(literalOf('say "hi"', '"x"')).toBe('"say \\"hi\\""');
    expect(literalOf("it's", "'x'")).toBe("'it\\'s'");
  });

  it("changes a parameter's value in the code, and nothing else of its line", () => {
    const [, frequency] = paramsOf(code);
    const next = withParam(code, frequency, 450);
    expect(next.split("\n")[2]).toBe('frequency = 450 #@param {type:"slider", min:10, max:600, step:10}');
    expect(next.split("\n").filter((l, i) => l !== code.split("\n")[i])).toHaveLength(1);
  });
});

describe("writing a parameter into the note", () => {
  const body = "# Signal\n\n```python\nx = 1\nf = 300  # @param {type:\"number\"}\n```\n\nText.\n";
  const start = body.indexOf("```python");
  const end = body.indexOf("```\n\nText") + 3;

  it("changes the block's line in the note's text", () => {
    expect(writeParam(body, start, end, 1, 'f = 300  # @param {type:"number"}', 'f = 42  # @param {type:"number"}')).toBe(body.replace("f = 300", "f = 42"));
  });

  it("keeps a container's prefix, as in a quote", () => {
    const quoted = "> ```python\n> f = 1  # @param {type:\"number\"}\n> ```\n";
    expect(writeParam(quoted, 0, quoted.length - 1, 0, 'f = 1  # @param {type:"number"}', 'f = 2  # @param {type:"number"}')).toBe(quoted.replace("f = 1", "f = 2"));
  });

  it("writes nothing where the line is no longer what it was", () => {
    expect(writeParam(body, start, end, 1, "f = 7", "f = 8")).toBeNull();
  });
});
