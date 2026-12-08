// SPDX-License-Identifier: AGPL-3.0-or-later
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { RunEnd } from "./PythonBar";
import { markStale, registerBlock, runAll, runOutOfDate, useRunAll } from "./runAll";

describe("runAll", () => {
  it("runs the blocks in their order, each after the one before has ended", async () => {
    const log: string[] = [];
    const block = (n: number) => async (): Promise<RunEnd> => {
      log.push(`start ${n}`);
      await Promise.resolve();
      log.push(`end ${n}`);
      return "done";
    };
    const off = [registerBlock("/V/a.md", 2, block(2)), registerBlock("/V/a.md", 1, block(1)), registerBlock("/V/b.md", 1, block(9))];
    await runAll("/V/a.md");
    expect(log).toEqual(["start 1", "end 1", "start 2", "end 2"]);
    off.forEach((f) => f());
  });

  it("stops at a block that fails, is stopped or was already running", async () => {
    for (const end of ["failed", "stopped", "busy"] as const) {
      const ran: number[] = [];
      const off = [1, 2, 3].map((n) => registerBlock("/V/a.md", n, async () => (ran.push(n), n === 2 ? end : "done")));
      await runAll("/V/a.md");
      expect(ran).toEqual([1, 2]);
      off.forEach((f) => f());
    }
  });

  it("says how many blocks can run and whether it goes, and runs once at a time", async () => {
    const { result } = renderHook(() => useRunAll("/V/a.md"));
    expect(result.current).toEqual({ blocks: 0, stale: 0, going: false });
    let finish = () => {};
    let runs = 0;
    let off = () => {};
    act(() => void (off = registerBlock("/V/a.md", 1, () => (runs++, new Promise<RunEnd>((r) => (finish = () => r("done")))))));
    expect(result.current).toEqual({ blocks: 1, stale: 0, going: false });
    let first!: Promise<void>;
    act(() => void (first = runAll("/V/a.md")));
    expect(result.current.going).toBe(true);
    await act(() => runAll("/V/a.md"));
    expect(runs).toBe(1);
    await act(async () => {
      finish();
      await first;
    });
    expect(result.current.going).toBe(false);
    act(off);
    expect(result.current.blocks).toBe(0);
  });

  it("a second pane's registration of the same block isn't taken back by the first's", () => {
    const { result } = renderHook(() => useRunAll("/V/a.md"));
    let first = () => {};
    let second = () => {};
    act(() => {
      first = registerBlock("/V/a.md", 1, async () => "done");
      second = registerBlock("/V/a.md", 1, async () => "done");
    });
    act(first);
    expect(result.current.blocks).toBe(1);
    act(second);
    expect(result.current.blocks).toBe(0);
  });
});

describe("out-of-date blocks (kept output and runs spec §3)", () => {
  it("runs only the blocks whose kept output is out of date, in order", async () => {
    const ran: number[] = [];
    const off = [1, 2, 3].map((n) => registerBlock("/V/s.md", n, async () => (ran.push(n), "done")));
    const stale = [markStale("/V/s.md", 3), markStale("/V/s.md", 2)];
    const { result } = renderHook(() => useRunAll("/V/s.md"));
    expect(result.current.stale).toBe(2);
    await act(() => runOutOfDate("/V/s.md"));
    expect(ran).toEqual([2, 3]);
    act(() => stale[0]!());
    expect(result.current.stale).toBe(1);
    stale[1]!();
    off.forEach((f) => f());
  });

  it("counts a stale block only while it can run", () => {
    const stale = markStale("/V/t.md", 1);
    const { result } = renderHook(() => useRunAll("/V/t.md"));
    expect(result.current.stale).toBe(0);
    let off = () => {};
    act(() => void (off = registerBlock("/V/t.md", 1, async () => "done")));
    expect(result.current.stale).toBe(1);
    act(() => off());
    stale();
  });
});
