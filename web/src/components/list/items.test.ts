// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { chipsOf, filterItems, searchItems, sectionsOf, sortItems, type DataItem } from "./items";

const item = (id: string, more: Partial<DataItem> = {}): DataItem => ({ id, title: id, ...more });

describe("searchItems", () => {
  it("ranks titles that start with the words, then word starts, then holding them, then meta and tags", () => {
    const items = [item("Cookbook"), item("The plan", { meta: "/Work/plan" }), item("Book club"), item("Notes", { tags: ["book"] }), item("Old books")];
    expect(searchItems(items, "book").map((i) => i.id)).toEqual(["Book club", "Old books", "Cookbook", "Notes"]);
  });

  it("searches searchText and ignores case", () => {
    expect(searchItems([item("a", { searchText: "Bearer …1379" }), item("b")], "BEARER").map((i) => i.id)).toEqual(["a"]);
  });

  it("gives everything back for an empty query", () => {
    expect(searchItems([item("a"), item("b")], "  ")).toHaveLength(2);
  });
});

describe("chipsOf and filterItems", () => {
  const items = [
    item("a", { status: { label: "Changed", tone: "warn" }, tags: ["x", "x"] }),
    item("b", { tags: ["y"] }),
    item("c", { status: { label: "Changed", tone: "warn" }, tags: ["y", "x"] }),
  ];

  it("counts each status and tag once per item, tags by name", () => {
    expect(chipsOf(items)).toEqual({ statuses: [["Changed", 2]], tags: [["x", 2], ["y", 2]] });
  });

  it("offers no chip with nothing behind it", () => {
    expect(chipsOf([item("a")])).toEqual({ statuses: [], tags: [] });
  });

  it("combines tags with OR and the status with AND", () => {
    expect(filterItems(items, { status: null, tags: ["x", "y"] }).map((i) => i.id)).toEqual(["a", "b", "c"]);
    expect(filterItems(items, { status: "Changed", tags: ["y"] }).map((i) => i.id)).toEqual(["c"]);
  });
});

describe("sectionsOf", () => {
  it("groups in first-seen order, puts what needs doing first and the archived apart", () => {
    const items = [
      item("a", { group: "Work" }),
      item("b", { group: "Home" }),
      item("c", { group: "Work", primaryAction: { label: "Update copy", onSelect: () => {}, now: true } }),
      item("d", { group: "Work", archived: true }),
      item("e", { group: "Home", status: { label: "Expired", tone: "danger" } }),
    ];
    const { sections, archived } = sectionsOf(items);
    expect(sections.map((s) => [s.group, s.items.map((i) => i.id)])).toEqual([
      ["Work", ["c", "a"]],
      ["Home", ["e", "b"]],
    ]);
    expect(archived.map((i) => i.id)).toEqual(["d"]);
  });
});

describe("sortItems", () => {
  it("sorts by the key, numbers as numbers, and falls back to the title", () => {
    const items = [item("b", { sortKeys: { size: 10 } }), item("a", { sortKeys: { size: 9 } }), item("c", { sortKeys: { size: 100 } })];
    expect(sortItems(items, "size", "ascending").map((i) => i.id)).toEqual(["a", "b", "c"]);
    expect(sortItems(items, "size", "descending").map((i) => i.id)).toEqual(["c", "b", "a"]);
    expect(sortItems(items, "name", "ascending").map((i) => i.id)).toEqual(["a", "b", "c"]);
  });
});
