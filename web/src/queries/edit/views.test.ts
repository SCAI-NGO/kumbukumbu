// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { readViews, writeView, type ViewDraft } from "./views";

const BASE = `filters:
  and:
    - status == "active"
views:
  - type: table
    name: Open # the main one
    order:
      - file.name
      - status
      - due
    sort:
      - property: due
        direction: ASC
    limit: 10
  - type: table
    name: All
`;

describe("readViews", () => {
  it("reads each view's columns, sort, group and limit", () => {
    expect(readViews(BASE)).toEqual([
      { name: "Open", order: ["file.name", "status", "due"], sort: [{ property: "due", direction: "ASC" }], groupBy: null, limit: 10 },
      { name: "All", order: [], sort: [], groupBy: null, limit: null },
    ]);
  });

  it("takes a sort key without a direction as ascending, and a group as Obsidian writes it", () => {
    const [v] = readViews("views:\n  - type: table\n    name: V\n    sort:\n      - property: due\n    groupBy:\n      property: status\n      direction: DESC\n");
    expect(v).toMatchObject({ sort: [{ property: "due", direction: "ASC" }], groupBy: { property: "status", direction: "DESC" } });
  });
});

describe("writeView", () => {
  const [open] = readViews(BASE) as [ViewDraft];

  it("changes only what changed, keeping the rest byte for byte", () => {
    expect(writeView(BASE, 0, open, { ...open, limit: 25 })).toBe(BASE.replace("limit: 10", "limit: 25"));
    expect(writeView(BASE, 0, open, open)).toBe(BASE);
  });

  it("writes a new sort, a group and removes the limit", () => {
    const out = writeView(BASE, 0, open, { ...open, sort: [{ property: "status", direction: "DESC" }], groupBy: { property: "status", direction: "ASC" }, limit: null });
    expect(readViews(out)[0]).toEqual({ ...open, sort: [{ property: "status", direction: "DESC" }], groupBy: { property: "status", direction: "ASC" }, limit: null });
    expect(out).toContain("name: Open # the main one");
    expect(out).not.toContain("limit");
  });

  it("writes the columns in their new order", () => {
    const out = writeView(BASE, 0, open, { ...open, order: ["file.name", "due"] });
    expect(readViews(out)[0]!.order).toEqual(["file.name", "due"]);
    expect(out).toContain("views:\n  - type: table\n    name: Open # the main one\n");
  });
});
