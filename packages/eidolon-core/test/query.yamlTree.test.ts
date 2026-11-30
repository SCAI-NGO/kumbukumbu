// SPDX-License-Identifier: LGPL-3.0-or-later
// The YAML reader of bases and a query note's params: its work grows with the text, never with its square.
import { expect, test } from "vitest";
import { readYaml, YamlProblem } from "../src/query/yamlTree";

const problemOf = (text: string): YamlProblem => {
  try {
    readYaml(text);
  } catch (e) {
    if (e instanceof YamlProblem) return e;
    throw e;
  }
  throw new Error("read without a problem");
};

const keys = (n: number) => Array.from({ length: n }, (_, i) => `${i.toString(36)}:`).join("\n");

test("one map of many keys ends at the budget in linear time", () => {
  const text = keys(20_000);
  const started = performance.now();
  expect(problemOf(text).tooLarge).toBe(true);
  expect(performance.now() - started).toBeLessThan(1000);
});

test("a large text of few nodes is read in linear time", () => {
  const started = performance.now();
  expect(readYaml("a: " + "x ".repeat(500_000))).toMatchObject({ kind: "map" });
  expect(performance.now() - started).toBeLessThan(1000);
});

test("a key twice in a map is an error that says where", () => {
  for (const [text, line] of [
    ["a: 1\nb: 2\na: 3", 3],
    ["{a: 1, a: 2}", 1],
    ["x:\n  y: 1\n  'y': 2", 3],
  ] as const) {
    const problem = problemOf(text);
    expect(problem.tooLarge).toBe(false);
    expect(problem.message).toMatch(new RegExp(`^Map keys must be unique at line ${line}, column \\d+`));
  }
});

test("the same key in different maps, and an alias of a map used twice, are fine", () => {
  expect(readYaml("a: {k: 1}\nb: {k: 2}")).toMatchObject({ kind: "map" });
  expect(readYaml("a: &m {k: 1}\nb: *m\nc: *m")).toMatchObject({ kind: "map" });
});
