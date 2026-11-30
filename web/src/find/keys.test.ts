// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it, vi } from "vitest";
import { isFindKey, isFindVaultKey, isReplaceKey } from "./keys";

const platform = (name: string) => vi.spyOn(navigator, "platform", "get").mockReturnValue(name);
const key = (init: KeyboardEventInit) => new KeyboardEvent("keydown", init);

afterEach(() => vi.restoreAllMocks());

describe("the find keys", () => {
  it("find is Ctrl+F, and Cmd+F on a Mac, with no other modifier", () => {
    platform("Linux x86_64");
    expect(isFindKey(key({ key: "f", ctrlKey: true }))).toBe(true);
    expect(isFindKey(key({ key: "f", metaKey: true }))).toBe(false);
    expect(isFindKey(key({ key: "f", ctrlKey: true, shiftKey: true }))).toBe(false);
    expect(isFindKey(key({ key: "g", ctrlKey: true }))).toBe(false);
    platform("MacIntel");
    expect(isFindKey(key({ key: "f", metaKey: true }))).toBe(true);
    expect(isFindKey(key({ key: "f", ctrlKey: true }))).toBe(false);
  });

  it("replace is Ctrl+H, and Option+Cmd+F on a Mac", () => {
    platform("Linux x86_64");
    expect(isReplaceKey(key({ key: "h", ctrlKey: true }))).toBe(true);
    expect(isReplaceKey(key({ key: "h", ctrlKey: true, altKey: true }))).toBe(false);
    expect(isReplaceKey(key({ key: "h", ctrlKey: true, shiftKey: true }))).toBe(false);
    expect(isReplaceKey(key({ key: "h", metaKey: true }))).toBe(false);
    expect(isReplaceKey(key({ key: "h" }))).toBe(false);
    platform("MacIntel");
    // Option types ƒ on a Mac, so the key is told by its place.
    expect(isReplaceKey(key({ key: "ƒ", code: "KeyF", metaKey: true, altKey: true }))).toBe(true);
    expect(isReplaceKey(key({ key: "f", code: "KeyF", metaKey: true }))).toBe(false);
    expect(isReplaceKey(key({ key: "h", code: "KeyH", metaKey: true }))).toBe(false);
    expect(isReplaceKey(key({ key: "ƒ", code: "KeyF", metaKey: true, altKey: true, shiftKey: true }))).toBe(false);
  });

  it("find in the vault is Ctrl+Shift+F, and Cmd+Shift+F on a Mac", () => {
    platform("Linux x86_64");
    expect(isFindVaultKey(key({ key: "F", ctrlKey: true, shiftKey: true }))).toBe(true);
    expect(isFindVaultKey(key({ key: "f", ctrlKey: true }))).toBe(false);
    expect(isFindVaultKey(key({ key: "F", ctrlKey: true, shiftKey: true, altKey: true }))).toBe(false);
    platform("MacIntel");
    expect(isFindVaultKey(key({ key: "F", metaKey: true, shiftKey: true }))).toBe(true);
    expect(isFindVaultKey(key({ key: "F", ctrlKey: true, shiftKey: true }))).toBe(false);
  });
});
