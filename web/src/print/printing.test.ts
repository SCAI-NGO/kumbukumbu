// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { listenForPrint, printNote, settle, usePrinting, waiting } from "./printing";

// As main.tsx does, once.
listenForPrint();

beforeEach(() => {
  document.body.innerHTML = `
    <div data-pane="left"><div data-note-scroller><h1>Left</h1></div></div>
    <div data-pane="right" aria-current="true"><div data-note-scroller id="shown"><details><summary>Fold</summary>Text</details></div></div>`;
});

afterEach(() => {
  dispatchEvent(new Event("afterprint"));
  vi.restoreAllMocks();
});

const shown = () => document.getElementById("shown")!;

it("prints the focused pane's note, drawn in full, with its folds open, its title at the top of every page", async () => {
  let atPrint: { root: boolean; other: boolean; printing: boolean; open: boolean; page: string } | null = null;
  vi.spyOn(window, "print").mockImplementation(() => {
    atPrint = {
      root: shown().hasAttribute("data-print-root"),
      other: document.querySelector('[data-pane="left"] [data-print-root]') !== null,
      printing: usePrinting.getState().printing,
      open: shown().querySelector("details")!.open,
      page: [...document.head.querySelectorAll("style")].map((s) => s.textContent).join(""),
    };
  });
  await printNote('Plan "Q3"');
  expect(atPrint).toEqual({ root: true, other: false, printing: true, open: true, page: expect.stringContaining('content: "Plan \\"Q3\\""') });

  dispatchEvent(new Event("afterprint"));
  expect(shown().hasAttribute("data-print-root")).toBe(false);
  expect(shown().querySelector("details")!.open).toBe(false);
  expect(usePrinting.getState().printing).toBe(false);
  expect(document.head.querySelector("style")).toBeNull();
});

it("waits for the blocks still drawing before it prints", async () => {
  const pending = document.createElement("p");
  pending.setAttribute("data-print-pending", "");
  shown().append(pending);
  const print = vi.spyOn(window, "print").mockImplementation(() => {});
  setTimeout(() => pending.remove(), 250);
  const printed = printNote("Plan");
  await new Promise((r) => setTimeout(r, 200));
  expect(print).not.toHaveBeenCalled();
  await printed;
  expect(print).toHaveBeenCalledOnce();
});

it("gives up waiting after its limit", async () => {
  shown().innerHTML = "<p data-print-pending></p>";
  const started = Date.now();
  await settle(shown(), 300);
  expect(waiting(shown())).toBe(true);
  expect(Date.now() - started).toBeLessThan(1_000);
});

it("prints the page as it is where no note is shown in Read mode", async () => {
  document.body.innerHTML = "<main>Settings</main>";
  const print = vi.spyOn(window, "print").mockImplementation(() => {});
  await printNote("Plan");
  expect(print).toHaveBeenCalledOnce();
  expect(document.querySelector("[data-print-root]")).toBeNull();
  expect(usePrinting.getState().printing).toBe(false);
});

it("marks the note for the browser's own print too, until it ends", () => {
  dispatchEvent(new Event("beforeprint"));
  expect(shown().hasAttribute("data-print-root")).toBe(true);
  expect(usePrinting.getState().printing).toBe(true);
  dispatchEvent(new Event("afterprint"));
  expect(shown().hasAttribute("data-print-root")).toBe(false);
});

it("prints the element it is given, the manuscript, instead of the pane's note", async () => {
  document.body.insertAdjacentHTML("beforeend", '<div data-print-shown id="manuscript"><h1>Book</h1></div>');
  const manuscript = document.getElementById("manuscript")!;
  let marked: boolean[] = [];
  vi.spyOn(window, "print").mockImplementation(() => {
    marked = [manuscript.hasAttribute("data-print-root"), shown().hasAttribute("data-print-root")];
  });
  await printNote("Book", manuscript);
  expect(marked).toEqual([true, false]);
});

it("prints an element marked data-print-shown from the browser's own Print, over the pane's note", () => {
  document.body.insertAdjacentHTML("beforeend", '<div data-print-shown id="manuscript"><h1>Book</h1></div>');
  dispatchEvent(new Event("beforeprint"));
  expect(document.getElementById("manuscript")!.hasAttribute("data-print-root")).toBe(true);
  expect(shown().hasAttribute("data-print-root")).toBe(false);
});
