// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import AddPropertyDialog from "./AddPropertyDialog";

afterEach(cleanup);

describe("Add property", () => {
  it("starts with the name an embedded query asks for, the value to fill in (E3)", async () => {
    const onAdd = vi.fn(async () => null);
    render(<AddPropertyDialog name="month" onAdd={onAdd} onClose={vi.fn()} />);
    expect(screen.getByLabelText("Name")).toHaveValue("month");
    expect(screen.getByLabelText("Value")).toHaveFocus();
    await userEvent.keyboard("12");
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(onAdd).toHaveBeenCalledWith("month", "12");
  });
});
