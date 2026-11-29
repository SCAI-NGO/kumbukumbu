// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { cut, type Tool } from "./toolbarCut";

const all: Tool[] = ["newNote", "newFolder", "sort", "reveal", "collapse", "find", "calendar", "board", "recent", "upload", "menu"];
const reading: Tool[] = ["sort", "reveal", "collapse", "find", "calendar", "board", "recent", "menu"];
/** + New note in IBM Plex Sans, 14 px medium: about 100 px. */
const newNote = 100;

describe("the toolbar's cut by width", () => {
  it.each([
    // The phone's drawer at 375 px: 318 px, less its 1 px border and the row's padding. The structure stays first.
    [301, all, { shown: ["newNote", "newFolder", "sort", "reveal", "menu"], inMenu: ["upload", "recent", "board", "calendar", "find", "collapse"] }],
    // Room for one more: Upload goes first, then Recent changes, Board, Calendar and Find.
    [newNote + 8 * 48, all, { shown: ["newNote", "newFolder", "sort", "reveal", "collapse", "find", "calendar", "board", "menu"], inMenu: ["upload", "recent"] }],
    [newNote + 10 * 48, all, { shown: all, inMenu: [] }],
    // Without write there is neither New note, New folder nor Upload: the room goes to the rest.
    [301, reading, { shown: ["sort", "reveal", "collapse", "find", "calendar", "menu"], inMenu: ["recent", "board"] }],
  ])("at %i px", (width, tools, expected) => {
    expect(cut(width, tools, newNote)).toEqual(expected);
  });

  it("keeps everything that fits exactly, and cuts at a pixel less", () => {
    const fits = newNote + 10 * 48;
    expect(cut(fits, all, newNote)).toEqual({ shown: all, inMenu: [] });
    expect(cut(fits - 1, all, newNote).inMenu).toEqual(["upload"]);
  });

  it("then cuts from the right, keeping the order; New note and ⋯ always stay", () => {
    expect(cut(newNote + 2 * 48, all, newNote)).toEqual({
      shown: ["newNote", "newFolder", "menu"],
      inMenu: ["upload", "recent", "board", "calendar", "find", "sort", "reveal", "collapse"],
    });
    expect(cut(100, all, newNote).shown).toEqual(["newNote", "menu"]);
  });

  it("shows everything while the width is unknown", () => {
    expect(cut(0, all, newNote)).toEqual({ shown: all, inMenu: [] });
  });
});
