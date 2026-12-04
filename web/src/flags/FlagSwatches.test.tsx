// SPDX-License-Identifier: AGPL-3.0-or-later
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import FlagSwatches from "./FlagSwatches";

describe("FlagSwatches", () => {
  it("offers the six colours, Done, Important and No flag, each by its name", () => {
    render(<FlagSwatches value={null} onPick={() => {}} />);
    expect(screen.getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual([
      "Red flag",
      "Green flag",
      "Blue flag",
      "Purple flag",
      "Yellow flag",
      "White flag",
      "Done",
      "Important",
      "No flag",
    ]);
  });

  it("marks the flag that is set, and picks with one click", async () => {
    const onPick = vi.fn();
    render(<FlagSwatches value="blue" onPick={onPick} />);
    expect(screen.getByRole("button", { name: "Blue flag" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "No flag" })).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onPick).toHaveBeenCalledWith("done");
    await userEvent.click(screen.getByRole("button", { name: "No flag" }));
    expect(onPick).toHaveBeenLastCalledWith(null);
  });

  it("as a filter, lets go on a second click and has no No flag", async () => {
    const onPick = vi.fn();
    render(<FlagSwatches value="red" onPick={onPick} clears />);
    expect(screen.queryByRole("button", { name: "No flag" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Red flag" }));
    expect(onPick).toHaveBeenCalledWith(null);
  });
});
