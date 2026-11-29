// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { currentCell, editorKind, fieldText, propertyOfColumn, sameAsShown, valueOf, withValue } from "./cellEdit";

describe("propertyOfColumn", () => {
  it.each([
    ["status", "status"],
    ["note.status", "status"],
    ['note["start date"]', "start date"],
    ["file.name", null],
    ["formula.daysLeft", null],
    ["this.month", null],
  ])("%s → %s", (column, property) => expect(propertyOfColumn(column)).toBe(property));
});

describe("editorKind", () => {
  it("edits a value as what it is, an empty one as the vault declares it", () => {
    expect(editorKind({ t: "number", v: 3 }, null)).toBe("number");
    expect(editorKind({ t: "date", v: "2026-12-14T00:00:00", time: false }, null)).toBe("date");
    expect(editorKind({ t: "date", v: "2026-12-14T10:30:00", time: true }, null)).toBe("datetime");
    expect(editorKind({ t: "null" }, "date")).toBe("date");
    expect(editorKind({ t: "null" }, null)).toBe("text");
    expect(editorKind({ t: "null" }, "multitext")).toBe("list");
  });
});

describe("fieldText and valueOf", () => {
  it("shows raw values and reads them back", () => {
    expect(fieldText({ t: "date", v: "2026-12-14T00:00:00", time: false })).toBe("2026-12-14");
    expect(fieldText({ t: "list", v: [{ t: "text", v: "home" }, { t: "text", v: "diy" }] })).toBe("home, diy");
    expect(valueOf("number", "4.5")).toEqual({ value: 4.5 });
    expect(valueOf("number", "lots")).toEqual({ refused: "Write a number, like 12 or 4.5." });
    expect(valueOf("date", "2026-12-15")).toEqual({ value: "2026-12-15" });
    expect(valueOf("list", "home, diy, ")).toEqual({ value: ["home", "diy"] });
    expect(valueOf("text", "")).toEqual({ value: null });
    expect(valueOf("text", "  waiting ")).toEqual({ value: "  waiting " });
  });
});

describe("withValue", () => {
  it("changes only the one value", () => {
    const note = "---\nstatus: active # set by hand\ndue: 2026-12-14\n---\n# Shed\n";
    expect(withValue(note, "status", "waiting")).toBe(note.replace("status: active", "status: waiting"));
    expect(withValue("# Shed\n", "done", true)).toBe("---\ndone: true\n---\n# Shed\n");
  });
});

describe("sameAsShown", () => {
  it("compares the note's value now with the one the table showed", () => {
    const note = "---\nstatus: waiting\ndue: 2026-12-14\n---\n";
    expect(sameAsShown({ t: "text", v: "active" }, currentCell(note, "status", new Map()))).toBe(false);
    expect(sameAsShown({ t: "date", v: "2026-12-14T00:00:00", time: false }, currentCell(note, "due", new Map()))).toBe(true);
    expect(sameAsShown({ t: "null" }, currentCell(note, "owner", new Map()))).toBe(true);
  });
});
