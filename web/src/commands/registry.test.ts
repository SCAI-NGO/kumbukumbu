// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { shortcuts } from "../shortcuts/registry";
import { commands, entry, type CommandId } from "./registry";

describe("the command registry", () => {
  it("gives an entry the command's label, icon and block", () => {
    const run = () => {};
    const item = entry("note.history", run);
    expect(item).toMatchObject({ id: "note.history", label: "Note history…", icon: commands["note.history"].icon, group: "open", onSelect: run });
  });

  it("shows a key only where Kumbu² binds it", () => {
    expect(entry("file.rename", () => {}, { in: "tree" }).hint).toBe("F2");
    expect(entry("file.rename", () => {}, { in: "note" }).hint).toBeUndefined();
    expect(entry("file.trash", () => {}, { in: "tree" }).hint).toBe("Del");
    expect(entry("file.trash", () => {}, { in: "note" }).hint).toBeUndefined();
    expect(entry("note.present", () => {}, { in: "note" }).hint).toBe("F5");
  });

  it("names only keys the shortcuts window lists", () => {
    const listed = new Set(shortcuts.map((s) => s.id));
    for (const id of Object.keys(commands) as CommandId[]) {
      const key = (commands[id] as { key?: { shortcut: string } }).key;
      if (key) expect(listed).toContain(key.shortcut);
    }
  });

  it("marks Move to trash as destructive, in its own block", () => {
    expect(entry("file.trash", () => {}, { in: "tree" })).toMatchObject({ label: "Move to trash", danger: true, group: "danger" });
  });

  it("lets a call add to the entry", () => {
    expect(entry("file.trash", () => {}, { in: "tree", label: "Move to trash…", disabled: true })).toMatchObject({ label: "Move to trash…", disabled: true, hint: "Del" });
  });
});
