// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { cut, type Tool } from "./toolbarCut";

const all: Tool[] = ["newNote", "newFolder", "sort", "reveal", "collapse", "find", "calendar", "board", "recent", "menu"];
const reading: Tool[] = ["sort", "reveal", "collapse", "find", "calendar", "board", "recent", "menu"];
/** + New note in IBM Plex Sans, 14 px medium: about 100 px. */
const newNote = 100;

describe("the toolbar's cut by priority (UX package spec §3)", () => {
  it.each([
    // Everything fits.
    [newNote + 9 * 48, all, { shown: all, inMenu: [] }],
    // A pixel less: the lowest priority goes first, from the right.
    [newNote + 9 * 48 - 1, all, { shown: ["newNote", "newFolder", "sort", "reveal", "find", "calendar", "board", "recent", "menu"], inMenu: ["collapse"] }],
    // The tree's tools (1) go before the views (2).
    [newNote + 6 * 48, all, { shown: ["newNote", "newFolder", "find", "calendar", "board", "recent", "menu"], inMenu: ["sort", "reveal", "collapse"] }],
    // Medium: New note and New folder.
    [newNote + 2 * 48, all, { shown: ["newNote", "newFolder", "menu"], inMenu: ["sort", "reveal", "collapse", "find", "calendar", "board", "recent"] }],
    // Narrowest: New folder (3) goes last, and the menu gives everything back in the toolbar's order.
    [newNote + 48, all, { shown: ["newNote", "menu"], inMenu: ["newFolder", "sort", "reveal", "collapse", "find", "calendar", "board", "recent"] }],
    // Without write there is neither New note nor New folder: the room goes to the rest.
    [301, reading, { shown: ["sort", "find", "calendar", "board", "recent", "menu"], inMenu: ["reveal", "collapse"] }],
  ])("at %i px", (width, tools, expected) => {
    expect(cut(width, tools, newNote)).toEqual(expected);
  });

  it("keeps New note and ⋯ however narrow", () => {
    expect(cut(10, all, newNote).shown).toEqual(["newNote", "menu"]);
  });

  it("shows everything while the width is unknown", () => {
    expect(cut(0, all, newNote)).toEqual({ shown: all, inMenu: [] });
  });
});
