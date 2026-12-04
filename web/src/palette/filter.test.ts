// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { wordMatch } from "./filter";

describe("wordMatch", () => {
  it("finds words in any order, ignoring case", () => expect(wordMatch("WORK plan")("Work/plan")).toBe(0));
  it("ranks words that start a word before words inside one", () => {
    expect(wordMatch("plan")("Plan b")).toBe(0);
    expect(wordMatch("plan")("Replan")).toBe(1);
  });
  it("needs every word", () => expect(wordMatch("plan zzz")("Work/plan")).toBeNull());
});
