// SPDX-License-Identifier: AGPL-3.0-or-later
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import type { TreeFolder, TreeNote } from "../api/notes";
import { rows } from "./TreeDrawer";
import { orderTree, treeOrders, useTreeOrder } from "./treeOrder";

const note = (path: string, writtenAt?: string | null, createdAt?: string | null): TreeNote => ({
  name: path.split("/").at(-1)!,
  path,
  size: 10,
  kind: "note",
  mediaType: "text/markdown",
  writtenAt,
  createdAt,
});
const folder = (path: string, writtenAt: string | null | undefined, folders: TreeFolder[], notes: TreeNote[]): TreeFolder => ({ name: path.split("/").at(-1)!, path, writtenAt, folders, notes });

// As the server sends it: by name, folders first; a folder's `writtenAt` is the newest write anywhere below it.
const root = folder(
  "/Notes",
  "2026-11-14T10:00:00Z",
  [
    folder("/Notes/Archive", "2026-11-01T09:00:00Z", [], [note("/Notes/Archive/old.md", "2026-11-01T09:00:00Z")]),
    folder("/Notes/Empty", null, [], []),
    folder("/Notes/Pump", "2026-11-14T10:00:00Z", [folder("/Notes/Pump/Deep", "2026-11-14T10:00:00Z", [], [note("/Notes/Pump/Deep/new.md", "2026-11-14T10:00:00Z")])], [note("/Notes/Pump/a.md", "2026-10-01T09:00:00Z")]),
    folder("/Notes/Recipes", "2026-11-01T09:00:00Z", [], [note("/Notes/Recipes/soup.md", "2026-11-01T09:00:00Z")]),
  ],
  [note("/Notes/a.md", "2026-11-02T09:00:00Z"), note("/Notes/b.md", null), note("/Notes/c.md", "2026-11-13T09:00:00Z")],
);

beforeEach(() => localStorage.clear());

describe("orderTree", () => {
  it("Name is today's order", () => {
    expect(orderTree(root, "name")).toEqual(root);
  });

  it("a folder is as new as its newest file at any depth", () => {
    expect(orderTree(root, "changed").folders.map((f) => f.name)).toEqual(["Pump", "Archive", "Recipes", "Empty"]);
  });

  it("files newest first, and ties keep the name's order", () => {
    expect(orderTree(root, "changed").notes.map((n) => n.name)).toEqual(["c.md", "a.md", "b.md"]);
    expect(orderTree(root, "changed").folders.slice(1, 3).map((f) => f.name)).toEqual(["Archive", "Recipes"]);
  });

  it("folders stay above files", () => {
    // The root's c.md is newer than Archive, Recipes and Empty; still every folder of a level comes before its files.
    const shown = rows(orderTree(root, "changed"), { "/Notes/Pump": true });
    const level = (depth: number) => shown.filter((r) => r.depth === depth).map((r) => (r.kind === "folder" ? r.folder.name : r.path.split("/").at(-1)));
    expect(level(0)).toEqual(["Pump", "Archive", "Recipes", "Empty", "c.md", "a.md", "b.md"]);
    expect(level(1)).toEqual(["Deep", "a.md"]);
  });

  it("an empty folder without a time goes last", () => {
    expect(orderTree(root, "changed").folders.at(-1)!.name).toBe("Empty");
  });

  it("Name Z to A turns the name's order round, folders still above files", () => {
    const shown = orderTree(root, "name-desc");
    expect(shown.folders.map((f) => f.name)).toEqual(["Recipes", "Pump", "Empty", "Archive"]);
    expect(shown.notes.map((n) => n.name)).toEqual(["c.md", "b.md", "a.md"]);
  });

  it("Modified oldest first, what has no time still last", () => {
    expect(orderTree(root, "changed-asc").folders.map((f) => f.name)).toEqual(["Archive", "Recipes", "Pump", "Empty"]);
    expect(orderTree(root, "changed-asc").notes.map((n) => n.name)).toEqual(["a.md", "c.md", "b.md"]);
  });

  it("Created orders by when each came into being, a folder by the oldest file below it", () => {
    const made = folder(
      "/Notes",
      null,
      [
        { ...folder("/Notes/Old", null, [], [note("/Notes/Old/x.md", null, "2026-01-01T09:00:00Z")]), createdAt: "2026-01-01T09:00:00Z" },
        { ...folder("/Notes/New", null, [], [note("/Notes/New/y.md", null, "2026-11-01T09:00:00Z")]), createdAt: "2026-11-01T09:00:00Z" },
      ],
      [note("/Notes/a.md", "2026-11-20T09:00:00Z", "2026-03-01T09:00:00Z"), note("/Notes/b.md", "2026-01-01T09:00:00Z", "2026-10-01T09:00:00Z"), note("/Notes/c.md")],
    );
    expect(orderTree(made, "created").folders.map((f) => f.name)).toEqual(["New", "Old"]);
    expect(orderTree(made, "created").notes.map((n) => n.name)).toEqual(["b.md", "a.md", "c.md"]);
    expect(orderTree(made, "created-asc").notes.map((n) => n.name)).toEqual(["a.md", "b.md", "c.md"]);
  });

  it("the app's own folders stay at the top of their level in every order, in the order given", () => {
    const pinned = ["/Notes/Recipes", "/Notes/Empty"];
    for (const order of treeOrders) {
      expect(orderTree(root, order, pinned).folders.map((f) => f.name).slice(0, 2)).toEqual(["Recipes", "Empty"]);
    }
    expect(orderTree(root, "name", pinned).folders.map((f) => f.name)).toEqual(["Recipes", "Empty", "Archive", "Pump"]);
  });

  it("a pinned path that isn't there changes nothing", () => {
    expect(orderTree(root, "name", ["/Notes/Calendar"])).toEqual(root);
  });
});

describe("useTreeOrder", () => {
  it("the choice is remembered on the device, for each vault on its own", () => {
    const first = renderHook(() => useTreeOrder("Work"));
    expect(first.result.current[0]).toBe("name");
    act(() => first.result.current[1]("created"));
    expect(first.result.current[0]).toBe("created");
    first.unmount();
    expect(renderHook(() => useTreeOrder("Work")).result.current[0]).toBe("created");
    expect(renderHook(() => useTreeOrder("Home")).result.current[0]).toBe("name");
  });

  it("follows the vault shown", () => {
    localStorage.setItem("kumbu.treeOrder.Home", "name-desc");
    const hook = renderHook(({ vault }) => useTreeOrder(vault), { initialProps: { vault: "Work" } });
    expect(hook.result.current[0]).toBe("name");
    hook.rerender({ vault: "Home" });
    expect(hook.result.current[0]).toBe("name-desc");
  });

  it("a vault without a choice of its own takes the one this device made before orders were per vault", () => {
    localStorage.setItem("kumbu.treeOrder", "changed");
    expect(renderHook(() => useTreeOrder("Work")).result.current[0]).toBe("changed");
  });

  it("a blocked storage still orders, by name", () => {
    const get = Storage.prototype.getItem;
    Storage.prototype.getItem = () => {
      throw new Error("blocked");
    };
    try {
      expect(renderHook(() => useTreeOrder("Work")).result.current[0]).toBe("name");
    } finally {
      Storage.prototype.getItem = get;
    }
  });
});
