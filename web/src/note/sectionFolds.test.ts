// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { foldKeys, foldsAround } from "./sectionFolds";
import { outline } from "./outline";

const body = ["# Plan", "a", "## Goals", "b", "### Detail", "c", "## Notes", "d", "## Notes", "e"].join("\n");

describe("foldKeys", () => {
  it("keys each heading by level and text, a repeat by its occurrence", () => {
    expect([...foldKeys(outline(body)).values()]).toEqual(["1:Plan", "2:Goals", "3:Detail", "2:Notes", "2:Notes#2"]);
  });
});

describe("foldsAround", () => {
  it("names the sections that hold a heading", () => {
    expect(foldsAround(outline(body), 5)).toEqual(["2:Goals", "1:Plan"]);
    expect(foldsAround(outline(body), 1)).toEqual([]);
    expect(foldsAround(outline(body), 99)).toEqual([]);
  });
});
