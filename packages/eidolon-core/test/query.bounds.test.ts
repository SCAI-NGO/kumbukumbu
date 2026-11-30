// SPDX-License-Identifier: LGPL-3.0-or-later
// What a method reads and builds counts against the bounds, as on the server: a formula is anyone's input.
import { expect, test } from "vitest";
import { QueryError } from "../src/query/errors";
import { Evaluator } from "../src/query/evaluator";
import { QueryNote } from "../src/query/note";
import { Properties } from "../src/query/properties";
import { QueryVault } from "../src/query/vault";

const plain = new QueryNote("a.md", "", Properties.read(""));

function run(expression: string, note = plain, vault?: QueryVault) {
  const evaluator = new Evaluator();
  const expr = evaluator.compile(expression);
  try {
    return evaluator.evaluate(expr, { note, this: null, now: "2026-01-01T12:00:00", vault });
  } catch (e) {
    if (e instanceof QueryError) return e.code;
    throw e;
  }
}

test("a replace is refused at the size while it substitutes", () => {
  expect(run(`("b" + "a".repeat(999990)).replace("b", "$'".repeat(50))`)).toBe("too-large");
  expect(run(`"ab-ab".replace(/ab/g, "[$&]")`)).toEqual({ kind: "text", text: "[ab]-[ab]" });
});

test("hasTag counts the tags it reads for each tag asked", () => {
  const tagged = new QueryNote("t.md", `${Array.from({ length: 5000 }, (_, i) => `#t${i}`).join(" ")}\n`, Properties.read(""));
  const asked = Array(2000).fill(`"q"`).join(",");
  expect(run(`[${Array(40).fill("1").join(",")}].map(file.hasTag(${asked}))`, tagged)).toBe("too-large");
  expect(run(`file.hasTag("q", "t4999")`, tagged)).toEqual({ kind: "boolean", boolean: true });
});

test("hasLink counts the links it reads", () => {
  const linked = new QueryNote("l.md", Array.from({ length: 20000 }, (_, i) => `[[n${i}]] `).join(""), Properties.read(""));
  const vault = new QueryVault([linked]);
  expect(run(`"x".repeat(5000).split("").map(file.hasLink("zz"))`, linked, vault)).toBe("too-large");
  expect(run(`file.hasLink("n19999")`, linked, vault)).toEqual({ kind: "boolean", boolean: true });
});
