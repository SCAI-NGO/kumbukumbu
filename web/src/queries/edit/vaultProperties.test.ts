// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { confirmAnswer, confirmQuestion, declaredTypes, misfitsOf, scopeLine, semanticLine, usageLine } from "./vaultProperties";
import { property } from "./fakeVaultProperties";

const due = property({ name: "due", declared: "date", kinds: { date: 30, text: 1 }, misfits: { date: { count: 1, notes: [{ path: "/Work/Bike tune-up.md", value: "next spring" }] }, number: { count: 31, notes: [] } } });

describe("the sentences", () => {
  it("says whom a type applies to", () => {
    expect(scopeLine(due)).toBe("Applies to all 31 notes with due in this vault");
    expect(scopeLine(property({ name: "x", declared: "text", notes: 1 }))).toBe("Applies to the 1 note with x in this vault");
    expect(scopeLine(property({ name: "budget" }))).toBe("Not set for this vault yet");
  });

  it("counts the notes and what doesn't fit", () => {
    expect(usageLine(due)).toBe("31 notes · 1 doesn't fit");
    expect(usageLine({ ...due, misfits: {} })).toBe("31 notes · all fit");
    expect(usageLine({ ...due, misfits: { date: { count: 3, notes: [] } } })).toBe("31 notes · 3 don't fit");
    expect(usageLine(property({ name: "budget", notes: 5 }))).toBe("5 notes");
  });

  it("asks before a change, saying what fits", () => {
    expect(confirmQuestion(due, "text")).toBe("Read due as a text in all 31 notes?");
    expect(confirmAnswer(due, "text")).toBe("Values in notes stay as they are. All of them fit.");
    expect(confirmQuestion(due, "datetime")).toBe("Read due as a date & time in all 31 notes?");
    expect(confirmAnswer(due, "number")).toBe("Values in notes stay as they are. 31 won't fit and will be marked.");
    expect(confirmQuestion(due, "semantic")).toBe("Read due as semantic text in all 31 notes?");
    expect(confirmAnswer(due, "semantic")).toMatch(/^It stays text for Obsidian\. .* All values fit\.$/);
  });

  it("tells how far meaning has come", () => {
    expect(semanticLine(due)).toBeNull();
    expect(semanticLine(property({ name: "s", semantic: { embedded: 0, total: 34 } }))).toBe("Learning what 34 values mean…");
    expect(semanticLine(property({ name: "s", semantic: { embedded: 118, total: 120 } }))).toBe("Searchable by meaning · 118 of 120 understood");
  });
});

describe("misfitsOf", () => {
  const types = declaredTypes(new Map([["due", due], ["budget", property({ name: "Budget", declared: "number" })], ["owner", property({ name: "owner" })]]));

  it("marks a value that doesn't read as its declared type, by the engine's rule", () => {
    const found = misfitsOf("due: next spring\nbudget: 120\nowner: Ada", types);
    expect([...found]).toEqual([["due", { type: "date", fix: null }]]);
  });

  it("offers a fix only where the value already means one", () => {
    expect(misfitsOf('budget: "1e3"', types).get("budget")).toEqual({ type: "number", fix: 1000 });
    expect(misfitsOf("budget: lots", types).get("budget")).toEqual({ type: "number", fix: null });
  });

  it("leaves dates written either way and empty values alone", () => {
    expect(misfitsOf('due: "2026-11-02"\nbudget:', types).size).toBe(0);
    expect(misfitsOf("due: 2026-11-02T10:00", types).size).toBe(0);
  });
});
