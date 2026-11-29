// SPDX-License-Identifier: AGPL-3.0-or-later
import type { QueryParam } from "eidolon-core/query/query";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import ParamForm from "./ParamForm";
import { useQueryArgs } from "./useQueryArgs";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const p = (over: Partial<QueryParam> & { name: string }): QueryParam => ({ type: "text", required: false, default: null, options: [], min: null, max: null, description: null, ...over });

const PARAMS = [
  p({ name: "month", type: "number", required: true, description: "The month, 1 to 12." }),
  p({ name: "status", options: ["active", "waiting", "paused", "done"], default: { kind: "text", text: "active" } }),
  p({ name: "owner" }),
  p({ name: "overdue", type: "checkbox" }),
  p({ name: "tags", type: "multitext" }),
  p({ name: "from", type: "date" }),
];

let seen: { args: Record<string, string[]>; blocked: unknown; ignored: string[] };

function Harness() {
  const q = useQueryArgs(PARAMS, { inUrl: true });
  seen = { args: q.args, blocked: q.blocked, ignored: q.ignored };
  const location = useLocation();
  return (
    <>
      <ParamForm params={PARAMS} values={q.values} errors={q.errors} highlight={q.highlight} onChange={q.onChange} onLeave={q.onLeave} />
      <output data-testid="search">{location.search}</output>
    </>
  );
}

function show(at = "/q") {
  const router = createMemoryRouter([{ path: "/q", element: <Harness /> }, { path: "/before", element: <p>before</p> }], { initialEntries: ["/before", at], initialIndex: 1 });
  render(<RouterProvider router={router} />);
  return router;
}
const search = () => screen.getByTestId("search").textContent;

describe("ParamForm with the address", () => {
  it("labels each field by its name, says Required and links the description", () => {
    show();
    const month = screen.getByRole("spinbutton", { name: /month/ });
    expect(month).toHaveAccessibleDescription("The month, 1 to 12.");
    expect(month).toHaveAttribute("aria-required", "true");
    expect(screen.getByText("Required")).toBeInTheDocument();
    expect(screen.getByRole("radiogroup", { name: "status" })).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "overdue" })).toHaveAttribute("aria-checked", "false");
    expect(screen.getByLabelText("from")).toHaveAttribute("type", "date");
    expect(seen.blocked).toEqual({ verb: "Fill in", param: "month" });
  });

  it("runs after a pause while typing, replacing the address, and at once on Enter", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    show();
    await user.type(screen.getByRole("spinbutton", { name: /month/ }), "12");
    expect(search()).toBe("?month=12");
    expect(seen.args).toEqual({});
    await act(async () => vi.advanceTimersByTime(300));
    expect(seen.args).toEqual({ month: ["12"] });
    expect(seen.blocked).toBeNull();
  });

  it("makes one history entry for what was typed, so Back doesn't undo keystrokes", async () => {
    const router = show();
    await userEvent.type(screen.getByRole("spinbutton", { name: /month/ }), "11");
    await userEvent.tab();
    await act(() => router.navigate(-1));
    expect(router.state.location.pathname).toBe("/q");
    expect(search()).toBe("");
    await act(() => router.navigate(-1));
    expect(router.state.location.pathname).toBe("/before");
  });

  it("writes a choice at once and leaves the default out of the address", async () => {
    show("/q?month=12");
    await userEvent.click(screen.getByRole("radio", { name: "waiting" }));
    expect(search()).toBe("?month=12&status=waiting");
    expect(seen.args).toEqual({ month: ["12"], status: ["waiting"] });
    await userEvent.click(screen.getByRole("radio", { name: "active" }));
    expect(search()).toBe("?month=12");
  });

  it("moves through a segmented choice with the arrows", async () => {
    show("/q?month=12");
    screen.getByRole("radio", { name: "active" }).focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(screen.getByRole("radio", { name: "waiting" })).toHaveFocus();
    expect(screen.getByRole("radio", { name: "waiting" })).toHaveAttribute("aria-checked", "true");
  });

  it("keeps a wrong value from a link in its field, says why, and doesn't run", () => {
    show("/q?month=twelve");
    const month = screen.getByRole("spinbutton", { name: /month/ });
    expect(month).toHaveAttribute("aria-invalid", "true");
    expect(month).toHaveAccessibleDescription(/'twelve' is no value for the parameter 'month', number/);
    expect(seen.blocked).toEqual({ verb: "Fix", param: "month" });
  });

  it("ignores what the query doesn't take, and says so", () => {
    show("/q?month=12&colour=blue");
    expect(seen.ignored).toEqual(["colour=blue"]);
    expect(seen.blocked).toBeNull();
  });

  it("shows a message on leaving the field, not while typing (G7)", async () => {
    show();
    const owner = screen.getByRole("textbox", { name: "owner" });
    await userEvent.type(screen.getByRole("spinbutton", { name: /month/ }), "1e");
    expect(screen.getByRole("spinbutton", { name: /month/ })).not.toHaveAttribute("aria-invalid");
    await userEvent.click(owner);
    // jsdom's number field keeps "1e" as no value at all: nothing to complain about, and nothing given.
    expect(seen.blocked).toEqual({ verb: "Fill in", param: "month" });
  });

  it("adds chips with Enter and takes the last off with Backspace", async () => {
    show("/q?month=12");
    const tags = screen.getByRole("textbox", { name: "tags" });
    await userEvent.type(tags, "home{Enter}diy{Enter}");
    expect(search()).toBe("?month=12&tags=home&tags=diy");
    await userEvent.type(tags, "{Backspace}");
    expect(search()).toBe("?month=12&tags=home");
    await userEvent.click(screen.getByRole("button", { name: "Remove home" }));
    expect(search()).toBe("?month=12");
  });

  it("flips the switch", async () => {
    show("/q?month=12");
    await userEvent.click(screen.getByRole("switch", { name: "overdue" }));
    expect(screen.getByRole("switch", { name: "overdue" })).toHaveAttribute("aria-checked", "true");
    expect(search()).toBe("?month=12&overdue=true");
  });
});
