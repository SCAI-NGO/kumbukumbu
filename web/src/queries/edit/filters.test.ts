// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { conditionText, paramName, readFilters, writeFilters, type Condition, type Filters } from "./filters";

const BASE = `filters:
  and:
    - file.ext == "md" # notes only
    - '!file.inFolder("_archive")'
    - status == "active"
    - due.month == this.month
    - formula.daysLeft > -30
views:
  - type: table
    name: By date
`;

const cond = (over: Partial<Condition> & Pick<Condition, "property" | "op">): Condition => ({ kind: "condition", operand: null, ...over });

describe("conditionText and reading it back", () => {
  it.each<[Condition, string]>([
    [cond({ property: "status", op: "is", operand: { value: "active" } }), 'status == "active"'],
    [cond({ property: "status", op: "is not", operand: { value: 'say "hi"' } }), 'status != "say \\"hi\\""'],
    [cond({ property: "status", op: "is empty" }), "status.isEmpty()"],
    [cond({ property: "owner", op: "is", operand: { link: "Ada Byrne" } }), 'owner == link("Ada Byrne")'],
    [cond({ property: "due", op: "is in month", operand: { value: "12" } }), "due.month == 12"],
    [cond({ property: "due", op: "is in month", operand: { ask: "month" } }), "due.month == this.month"],
    [cond({ property: "due", op: "is before", operand: { value: "2026-12-15" } }), 'due < date("2026-12-15")'],
    [cond({ property: "due", op: "is after", operand: { ask: "due_from" } }), "due > this.due_from"],
    [cond({ property: "tags", op: "contains", operand: { value: "home" } }), 'tags.contains("home")'],
    [cond({ property: "done", op: "is checked" }), "done == true"],
    [cond({ property: "done", op: "is not checked" }), "done != true"],
    [cond({ property: "start date", op: "is empty" }), 'note["start date"].isEmpty()'],
    [cond({ property: "hours", op: "is", operand: { number: 4.5 } }), "hours == 4.5"],
    [cond({ property: "hours", op: "is not", operand: { number: -2 } }), "hours != -2"],
  ])("%o reads back from %s", (c, text) => {
    expect(conditionText(c)).toBe(text);
    const read = readFilters(`filters:\n  and:\n    - ${JSON.stringify(text)}\n`);
    expect("items" in read && read.items).toEqual([c]);
  });
});

describe("readFilters", () => {
  it("reads the default switches, the conditions and what it can't read", () => {
    const read = readFilters(BASE) as Filters;
    expect(read.match).toBe("and");
    expect(read.notesOnly).toBe(true);
    expect(read.includeArchive).toBe(false);
    expect(read.items).toEqual([
      cond({ property: "status", op: "is", operand: { value: "active" } }),
      cond({ property: "due", op: "is in month", operand: { ask: "month" } }),
      { kind: "expression", text: "formula.daysLeft > -30" },
    ]);
  });

  it("reads no filters as an empty and, archive included", () => {
    expect(readFilters("views: []\n")).toEqual({ match: "and", notesOnly: false, includeArchive: true, items: [] });
  });

  it("reads a single expression", () => {
    expect(readFilters('filters: status == "a"\n')).toEqual({ match: "and", notesOnly: false, includeArchive: true, items: [cond({ property: "status", op: "is", operand: { value: "a" } })] });
  });

  it("keeps a nested group as an expression, by its YAML", () => {
    const read = readFilters("filters:\n  or:\n    - a >= 1\n    - not:\n        - b\n") as Filters;
    expect(read.match).toBe("or");
    expect(read.items).toEqual([{ kind: "expression", text: "a >= 1" }, { kind: "group", yaml: "not:\n  - b" }]);
  });

  it("reads a nested group with a long run of spaces in linear time", () => {
    const run = " ".repeat(100_000);
    const started = performance.now();
    const read = readFilters(`filters:\n  or:\n    - a >= 1\n    - not:\n        - b${run}c\n`) as Filters;
    expect(performance.now() - started).toBeLessThan(200);
    expect(read.items[1]).toEqual({ kind: "group", yaml: `not:\n  - b${run}c` });
  });

  it("refuses a root group it can't show", () => {
    expect(readFilters("filters:\n  not:\n    - a\n")).toEqual({ unreadable: "The filters are a not group; edit them in Write." });
  });
});

describe("writeFilters", () => {
  const before = () => readFilters(BASE) as Filters;

  it("writes nothing when nothing changed", () => {
    expect(writeFilters(BASE, before(), before())).toBe(BASE);
  });

  it("changes one condition in place, the others and their comments kept", () => {
    const after = before();
    after.items[0] = cond({ property: "status", op: "is", operand: { value: "waiting" } });
    expect(writeFilters(BASE, before(), after)).toBe(BASE.replace('status == "active"', 'status == "waiting"'));
  });

  it("removes a condition and appends a new one", () => {
    const after = before();
    after.items.splice(1, 1);
    after.items.push(cond({ property: "done", op: "is not checked" }));
    expect(writeFilters(BASE, before(), after)).toBe(
      BASE.replace("    - due.month == this.month\n", "").replace("    - formula.daysLeft > -30\n", "    - formula.daysLeft > -30\n    - done != true\n"),
    );
  });

  it("switches the defaults", () => {
    const after = { ...before(), notesOnly: false, includeArchive: true };
    expect(writeFilters(BASE, before(), after)).toBe(BASE.replace('    - file.ext == "md" # notes only\n', "").replace(`    - '!file.inFolder("_archive")'\n`, ""));
    const fresh = readFilters("views: []\n") as Filters;
    expect(writeFilters("views: []\n", fresh, { ...fresh, notesOnly: true, includeArchive: false })).toBe(
      `views: []\nfilters:\n  and:\n    - file.ext == "md"\n    - '!file.inFolder("_archive")'\n`,
    );
  });

  it("changes all to any by renaming the key alone", () => {
    expect(writeFilters(BASE, before(), { ...before(), match: "or" })).toBe(BASE.replace("  and:", "  or:"));
  });

  it("turns a single expression into a list when one is added", () => {
    const text = 'filters: status == "a"\n';
    const read = readFilters(text) as Filters;
    expect(writeFilters(text, read, { ...read, items: [...read.items, cond({ property: "done", op: "is checked" })] })).toBe(
      'filters:\n  and:\n    - status == "a"\n    - done == true\n',
    );
  });

  it("never touches a group or an expression it can't read", () => {
    const text = "filters:\n  and:\n    - x > 1 # keep\n    - not:\n        - b\n";
    const read = readFilters(text) as Filters;
    const out = writeFilters(text, read, { ...read, items: [...read.items, cond({ property: "a", op: "is empty" })] });
    expect(out).toBe("filters:\n  and:\n    - x > 1 # keep\n    - not:\n        - b\n    - a.isEmpty()\n");
  });
});

describe("paramName", () => {
  it("names a parameter after its property, or its operator's word", () => {
    expect(paramName(cond({ property: "status", op: "is" }), [])).toBe("status");
    expect(paramName(cond({ property: "due", op: "is in month" }), [])).toBe("month");
    expect(paramName(cond({ property: "due", op: "is after" }), ["due"])).toBe("due_from");
    expect(paramName(cond({ property: "due", op: "is before" }), ["due", "due_from"])).toBe("due_to");
    expect(paramName(cond({ property: "status", op: "is" }), ["status"])).toBe("status_2");
    expect(paramName(cond({ property: "start date", op: "is" }), [])).toBe("start_date");
  });
});
