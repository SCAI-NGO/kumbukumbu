// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import type { Condition, Filters } from "./filters";
import { askedParams, isComplete, opsFor, saveDraft } from "./queryDraft";

const NOTE = `---
type: query
params:
  owner: { type: text }
---
Open projects.

\`\`\`base
filters:
  and:
    - file.ext == "md"
    - status == "active" # by hand
views:
  - type: table
    name: Open
\`\`\`
`;

const none = () => null;
const cond = (over: Partial<Condition> & Pick<Condition, "property" | "op">): Condition => ({ kind: "condition", operand: null, ...over });
const before: Filters = { match: "and", notesOnly: true, includeArchive: true, items: [cond({ property: "status", op: "is", operand: { value: "active" } })] };

describe("opsFor", () => {
  it("offers the operators of the property's type (C3)", () => {
    expect(opsFor("text")).toEqual(["is", "is not", "is empty"]);
    expect(opsFor("date")).toEqual(["is in month", "is before", "is after", "is empty"]);
    expect(opsFor("multitext")).toEqual(["contains", "is empty"]);
    expect(opsFor("checkbox")).toEqual(["is checked", "is not checked"]);
    expect(opsFor(null)).toEqual(["is", "is not", "is empty"]);
  });
});

describe("saveDraft", () => {
  it("writes only the changed filter and nothing else", () => {
    const after: Filters = { ...before, items: [...before.items, cond({ property: "done", op: "is not checked" })] };
    expect(saveDraft(NOTE, 0, { filters: { before, after } }, none)).toBe(NOTE.replace('    - status == "active" # by hand\n', '    - status == "active" # by hand\n    - done != true\n'));
  });

  it("unchanged, gives the note as it was", () => {
    expect(saveDraft(NOTE, 0, { filters: { before, after: before } }, none)).toBe(NOTE);
  });

  it("leaves out a condition still missing its value", () => {
    const after: Filters = { ...before, items: [...before.items, cond({ property: "status", op: "is not" })] };
    expect(isComplete(after.items[1]!)).toBe(false);
    expect(saveDraft(NOTE, 0, { filters: { before, after } }, none)).toBe(NOTE);
  });

  it("an asked value creates its parameter, a month 1 to 12, and makes the note a query (C4)", () => {
    const plain = NOTE.replace("type: query\nparams:\n  owner: { type: text }\n", "status: draft\n");
    const after: Filters = { ...before, items: [...before.items, cond({ property: "due", op: "is in month", operand: { ask: "month" } })] };
    const saved = saveDraft(plain, 0, { filters: { before, after } }, (p) => (p === "due" ? "date" : null));
    expect(saved.startsWith("---\nstatus: draft\nparams:\n  month:\n    type: number\n    min: 1\n    max: 12\ntype: query\n---\n")).toBe(true);
    expect(saved).toContain("    - due.month == this.month\n");
  });

  it("an asked value whose parameter exists keeps it as it is", () => {
    const after: Filters = { ...before, items: [...before.items, cond({ property: "owner", op: "is", operand: { ask: "owner" } })] };
    expect(saveDraft(NOTE, 0, { filters: { before, after } }, none)).toBe(NOTE.replace('# by hand\n', '# by hand\n    - owner == this.owner\n'));
  });
});

describe("askedParams", () => {
  it("names the parameters the conditions ask for, in order", () => {
    const items = [cond({ property: "due", op: "is after", operand: { ask: "due_from" } }), cond({ property: "x", op: "is", operand: { value: "1" } }), cond({ property: "owner", op: "is", operand: { ask: "owner" } })];
    expect(askedParams(items)).toEqual(["due_from", "owner"]);
  });
});
