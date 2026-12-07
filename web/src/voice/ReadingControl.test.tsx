// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import ReadingControl from "./ReadingControl";

afterEach(cleanup);

function show(status: "playing" | "paused" | "failed", error?: string) {
  const handlers = { onPause: vi.fn(), onResume: vi.fn(), onStop: vi.fn() };
  const view = render(<ReadingControl status={status} error={error} analyser={() => undefined} {...handlers} />);
  return { ...handlers, view };
}

describe("ReadingControl", () => {
  it("pauses and stops by its buttons", async () => {
    const user = userEvent.setup();
    const { onPause, onStop } = show("playing");
    expect(screen.getByRole("region", { name: "Reading aloud" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Pause" }));
    expect(onPause).toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Stop reading" }));
    expect(onStop).toHaveBeenCalled();
  });

  it("offers Resume while paused", async () => {
    const user = userEvent.setup();
    const { onResume } = show("paused");
    await user.click(screen.getByRole("button", { name: "Resume" }));
    expect(onResume).toHaveBeenCalled();
  });

  it("toggles with Space and stops with Escape, but leaves Space to a field", () => {
    const { onPause, onStop, view } = show("playing");
    fireEvent.keyDown(document.body, { key: " ", code: "Space" });
    expect(onPause).toHaveBeenCalledTimes(1);
    const field = document.createElement("textarea");
    document.body.append(field);
    fireEvent.keyDown(field, { key: " ", code: "Space" });
    expect(onPause).toHaveBeenCalledTimes(1);
    field.remove();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onStop).toHaveBeenCalled();
    view.unmount();
  });

  it("says why reading failed, and closes", async () => {
    const user = userEvent.setup();
    const { onStop } = show("failed", "voice.reading.errors.quota");
    expect(screen.getByRole("alert")).toHaveTextContent("This month's allowance for reading aloud is spent.");
    expect(screen.queryByRole("button", { name: "Pause" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(onStop).toHaveBeenCalled();
  });
});
