// SPDX-License-Identifier: AGPL-3.0-or-later
import { beforeEach, describe, expect, it } from "vitest";
import { CAPTURE_TARGETS, forgetCaptures } from "./shares";
import { recentTargets, rememberTarget } from "./targets";

beforeEach(() => localStorage.clear());

describe("the recent targets of a share", () => {
  it("are none at first", () => {
    expect(recentTargets("Work")).toEqual([]);
  });

  it("put the note used last first, each note once", () => {
    rememberTarget("Work", "A.md");
    rememberTarget("Work", "B.md");
    rememberTarget("Work", "A.md");
    expect(recentTargets("Work")).toEqual(["A.md", "B.md"]);
  });

  it("keep five, dropping the oldest", () => {
    for (const n of [1, 2, 3, 4, 5, 6]) rememberTarget("Work", `${n}.md`);
    expect(recentTargets("Work")).toEqual(["6.md", "5.md", "4.md", "3.md", "2.md"]);
  });

  it("are kept apart per vault", () => {
    rememberTarget("Work", "A.md");
    rememberTarget("Home", "B.md");
    expect(recentTargets("Work")).toEqual(["A.md"]);
    expect(recentTargets("Home")).toEqual(["B.md"]);
  });

  it.each(["{", "[1]", '{"Work":"x"}', '{"Work":[1,"A.md"]}', "null"])("are none when storage holds %s", (stored) => {
    localStorage.setItem(CAPTURE_TARGETS, stored);
    expect(recentTargets("Work")).toEqual([]);
    rememberTarget("Work", "A.md");
    expect(recentTargets("Work")).toEqual(["A.md"]);
  });

  it("are forgotten with the shares", () => {
    rememberTarget("Work", "A.md");
    forgetCaptures();
    expect(localStorage.getItem(CAPTURE_TARGETS)).toBeNull();
  });
});
