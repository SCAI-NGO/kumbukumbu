// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyLanguage, i18n } from "../i18n/i18n";
import { serveEmojis } from "../test/emoji";
import EmojiPicker from "./EmojiPicker";
import { forgetEmojiState, MAX_RECENT, rememberEmoji } from "./recent";

beforeEach(() => {
  localStorage.clear();
  forgetEmojiState();
});

afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  await applyLanguage("system");
  await i18n.changeLanguage("en");
});

function picker(props: { onRemove?(): void } = {}) {
  const onPick = vi.fn();
  const onClose = vi.fn();
  render(<EmojiPicker title="Icon for Work" onPick={onPick} onClose={onClose} {...props} />);
  return { onPick, onClose, dialog: screen.getByRole("dialog", { name: "Icon for Work" }) };
}

describe("the emoji picker", () => {
  it("reads its emojis from the app's own assets, never a CDN, and opens with the focus in the search", async () => {
    const fetches = serveEmojis();
    picker();
    expect(await screen.findByRole("gridcell", { name: "Grinning face" })).toBeInTheDocument();
    expect(fetches).toHaveLength(1);
    expect(fetches[0]).toMatch(/^\/assets\/emoji-[0-9a-f]+\/en\.json$/);
    expect(screen.getByRole("searchbox", { name: "Search emojis" })).toHaveFocus();
  });

  it("finds by name and tag, and Enter chooses the first found", async () => {
    serveEmojis();
    const { onPick, onClose } = picker();
    await screen.findByRole("gridcell", { name: "Grinning face" });
    await userEvent.type(screen.getByRole("searchbox"), "cat");
    expect(await screen.findByRole("gridcell", { name: "Cat face" })).toBeInTheDocument();
    expect(screen.queryByRole("gridcell", { name: "Grinning face" })).toBeNull();
    await userEvent.keyboard("{Enter}");
    expect(onPick).toHaveBeenCalledWith("🐱");
    expect(onClose).toHaveBeenCalled();
  });

  it("searches in the interface's language", async () => {
    await applyLanguage("de");
    const fetches = serveEmojis();
    render(<EmojiPicker title="Symbol" onPick={() => {}} onClose={() => {}} />);
    await screen.findByRole("gridcell", { name: "Grinsendes Gesicht" });
    expect(fetches[0]).toMatch(/\/de\.json$/);
    await userEvent.type(screen.getByRole("searchbox", { name: "Emojis suchen" }), "Katze");
    expect(await screen.findByRole("gridcell", { name: "Katzengesicht" })).toBeInTheDocument();
  });

  it("says so where nothing is found", async () => {
    serveEmojis();
    picker();
    await screen.findByRole("gridcell", { name: "Grinning face" });
    await userEvent.type(screen.getByRole("searchbox"), "zzz");
    expect(await screen.findByText("No emoji found")).toBeInTheDocument();
  });

  it("keeps the emojis chosen lately on this device, the last first, once each, at most 24", async () => {
    serveEmojis();
    const first = picker();
    expect(within(first.dialog).queryByRole("group", { name: "Recently used" })).toBeNull();
    await userEvent.click(await screen.findByRole("gridcell", { name: "Grinning face" }));
    cleanup();

    const second = picker();
    const recent = within(second.dialog).getByRole("group", { name: "Recently used" });
    await userEvent.click(within(recent).getByRole("button", { name: "😀" }));
    expect(second.onPick).toHaveBeenCalledWith("😀");
    expect(JSON.parse(localStorage.getItem("kumbu.emoji.recent")!)).toEqual(["😀"]);

    for (let i = 0; i < 30; i++) rememberEmoji(String.fromCodePoint(0x1f400 + i));
    rememberEmoji("😀");
    const kept = JSON.parse(localStorage.getItem("kumbu.emoji.recent")!) as string[];
    expect(kept).toHaveLength(MAX_RECENT);
    expect(kept[0]).toBe("😀");
  });

  it("hides the recent row while searching", async () => {
    serveEmojis();
    rememberEmoji("🌱");
    const { dialog } = picker();
    expect(within(dialog).getByRole("group", { name: "Recently used" })).toBeInTheDocument();
    await userEvent.type(screen.getByRole("searchbox"), "w");
    expect(within(dialog).queryByRole("group", { name: "Recently used" })).toBeNull();
  });

  it("changes the skin tone, kept on this device", async () => {
    serveEmojis();
    const { onPick } = picker();
    await screen.findByRole("gridcell", { name: "Waving hand" });
    await userEvent.click(screen.getByRole("button", { name: "Skin tone" }));
    expect(localStorage.getItem("kumbu.emoji.skinTone")).toBe("light");
    // The grid is laid out again with the tone once the browser is idle.
    await userEvent.click(await screen.findByText("👋🏻"));
    expect(onPick).toHaveBeenCalledWith("👋🏻");
  });

  it("offers Remove icon only where it is given", async () => {
    serveEmojis();
    const onRemove = vi.fn();
    const { onClose } = picker({ onRemove });
    await userEvent.click(screen.getByRole("button", { name: "Remove icon" }));
    expect(onRemove).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
    cleanup();
    picker();
    expect(screen.queryByRole("button", { name: "Remove icon" })).toBeNull();
  });

  it("closes on Escape", async () => {
    serveEmojis();
    const { onClose, onPick } = picker();
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalled();
    expect(onPick).not.toHaveBeenCalled();
  });
});
