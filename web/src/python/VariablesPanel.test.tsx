// SPDX-License-Identifier: AGPL-3.0-or-later
import { act, cleanup, render, renderHook, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PythonSession, Variable } from "./session";
import { toggleVariables, Variables, useVariablesOpen } from "./VariablesPanel";

afterEach(cleanup);

const df: Variable = { name: "df", type: "DataFrame", shape: [1200, 3], size: 28_800, value: "", frame: true };
const n: Variable = { name: "n", type: "int", shape: null, size: 28, value: "5", frame: false };

function fakeSession(variables: Variable[] | null, alive = true) {
  const listeners = new Set<() => void>();
  const session = {
    alive: () => alive,
    state: () => "idle",
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    inspect: vi.fn(async (q: { what: string }) =>
      q.what === "variables" ? variables : { frame: { columns: [{ name: "a", kind: "number", values: [1, 2] }] }, total: 1200, totalColumns: 3 },
    ),
  };
  return { session: session as unknown as PythonSession, inspect: session.inspect, changed: () => listeners.forEach((l) => l()) };
}

describe("the variables panel", () => {
  it("says how to start Python while the note has none", () => {
    const { session } = fakeSession([], false);
    render(<Variables session={session} onClose={() => {}} />);
    expect(screen.getByText("Python hasn't started for this note. Run a block, and its variables show here.")).toBeInTheDocument();
  });

  it("lists the variables with their type, shape and size", async () => {
    const { session } = fakeSession([df, n]);
    render(<Variables session={session} onClose={() => {}} />);
    const table = await screen.findByRole("table", { name: "Variables of the note's Python" });
    const rows = within(table).getAllByRole("row");
    expect(rows.map((r) => r.textContent)).toEqual(["NameTypeShapeSize", "dfDataFrame1,200 × 328.1 KB", "n= 5int28 B"]);
  });

  it("shows a frame's first rows on click, and hides them again", async () => {
    const { session, inspect } = fakeSession([df]);
    render(<Variables session={session} onClose={() => {}} />);
    const name = await screen.findByRole("button", { name: "df" });
    expect(name).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(name);
    expect(inspect).toHaveBeenCalledWith({ what: "head", name: "df" });
    expect(await screen.findByRole("table", { name: "First rows of df" })).toBeInTheDocument();
    expect(name).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(name);
    expect(screen.queryByRole("table", { name: "First rows of df" })).toBeNull();
  });

  it("asks again when a run has ended", async () => {
    const { session, inspect, changed } = fakeSession([n]);
    render(<Variables session={session} onClose={() => {}} />);
    await screen.findByRole("table", { name: "Variables of the note's Python" });
    await act(async () => changed());
    expect(inspect.mock.calls.filter(([q]) => q.what === "variables")).toHaveLength(2);
  });

  it("says when there are none, and closes", async () => {
    const onClose = vi.fn();
    const { session } = fakeSession([]);
    render(<Variables session={session} onClose={onClose} />);
    expect(await screen.findByText("No variables yet.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Close variables" }));
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe("whether a note's variables panel is open", () => {
  it("is shared by the note bar, the menu and the palette, per note", () => {
    const { result } = renderHook(() => [useVariablesOpen("/Work/a.md"), useVariablesOpen("/Work/b.md")]);
    expect(result.current).toEqual([false, false]);
    act(() => toggleVariables("/Work/a.md"));
    expect(result.current).toEqual([true, false]);
    act(() => toggleVariables("/Work/a.md"));
    expect(result.current).toEqual([false, false]);
  });
});
