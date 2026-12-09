// SPDX-License-Identifier: AGPL-3.0-or-later
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { dismissToast, showToast, Toasts, TOAST_MS } from "./Toast";

afterEach(() => {
  act(dismissToast);
  vi.useRealTimers();
});

describe("Toasts", () => {
  it("shows the message with its choices, and goes by itself", () => {
    vi.useFakeTimers();
    render(<Toasts />);
    act(() => showToast("“Plan” moved to trash", [{ label: "Undo", run: () => {} }]));
    expect(screen.getByRole("status")).toHaveTextContent("“Plan” moved to trash · Undo");
    act(() => vi.advanceTimersByTime(TOAST_MS));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("is drawn above a window (z-[55]), so its choices take the click, and below menus and the palette (z-[60])", () => {
    render(<Toasts />);
    act(() => showToast("Done: Milk", [{ label: "Undo", run: () => {} }]));
    expect(screen.getByRole("status")).toHaveClass("fixed", "z-[58]");
  });

  it("runs a choice and goes", async () => {
    const undo = vi.fn();
    render(<Toasts />);
    act(() => showToast("Moved", [{ label: "Undo", run: undo }]));
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(undo).toHaveBeenCalledOnce();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("stays and says why when a choice fails", async () => {
    render(<Toasts />);
    act(() => showToast("Moved", [{ label: "Undo", run: () => Promise.reject(new Error("refused")) }]));
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(screen.getByRole("status")).toHaveTextContent("Something went wrong. Try again.");
    expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled();
  });

  it("shows one at a time, the newest", () => {
    render(<Toasts />);
    act(() => showToast("First"));
    act(() => showToast("Second"));
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.getByRole("status")).toHaveTextContent("Second");
  });
});
