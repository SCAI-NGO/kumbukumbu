// SPDX-License-Identifier: AGPL-3.0-or-later
// The start screen: the app's name and one line while the app starts, from 300 ms after the page's start, so a quick
// start shows nothing; index.html shows the same before the app's first render.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Opening from "./Opening";

/** The page started `at` ms before the test's fake clock begins. */
function pageStartedAgo(at: number) {
  vi.useFakeTimers();
  const start = Date.now();
  vi.spyOn(performance, "now").mockImplementation(() => at + Date.now() - start);
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("Opening", () => {
  it("shows nothing in the first 300 ms of the page, then the app's name and that the notes are opening", () => {
    pageStartedAgo(100);
    const { container } = render(<Opening />);
    expect(container.textContent).toBe("");

    act(() => vi.advanceTimersByTime(199));
    expect(container.textContent).toBe("");
    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByRole("status").textContent).toBe("Opening your notes…");
    expect(screen.getByText("Kumbu²")).toBeTruthy();
  });

  it("shows at once when the page started more than 300 ms ago", () => {
    pageStartedAgo(500);
    render(<Opening />);
    expect(screen.getByRole("status").textContent).toBe("Opening your notes…");
  });

  it("is what the page shows before the app's first render, after the same 300 ms", () => {
    const page = new DOMParser().parseFromString(readFileSync(join(import.meta.dirname, "../../index.html"), "utf8"), "text/html");
    const root = page.getElementById("root")!;
    expect(root.querySelector('[role="status"]')?.textContent).toBe("Opening your notes…");
    expect(root.textContent).toContain("Kumbu²");
    const shown = root.firstElementChild as HTMLElement;
    expect(shown.style.opacity).toBe("0");
    expect(shown.style.animation).toContain("300ms");
  });
});
