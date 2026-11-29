// SPDX-License-Identifier: LGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { codeLines, splitLines } from "../src/links/text";
import { QueryNote } from "../src/query/note";
import { Properties } from "../src/query/properties";
import { Query } from "../src/query/query";

describe("fences in a note written with CRLF", () => {
  const crlf = "a\r\n```base\r\nviews:\r\n  - type: table\r\n    name: A\r\n```\r\nb\r\n";

  it("are code lines, as they are with LF", () => {
    expect(codeLines(splitLines(crlf))).toEqual([false, true, true, true, true, true, false]);
  });

  it("hold the base block a query runs", () => {
    expect(Query.read(new QueryNote("Q.md", crlf, Properties.read(crlf))).viewNames).toEqual(["A"]);
  });
});
