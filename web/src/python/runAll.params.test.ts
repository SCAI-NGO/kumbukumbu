// SPDX-License-Identifier: AGPL-3.0-or-later
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { paramChanged, ranAgain, registerCode, useChangedAbove } from "./runAll";

describe("a changed parameter and the blocks after it (ADR 0141)", () => {
  it("puts the later blocks that read it out of date until they run again", () => {
    const path = "/Work/Signal.md";
    const gone = [registerCode(path, 1, "f = 300  # @param {type:\"number\"}"), registerCode(path, 2, "plot(f * 2)"), registerCode(path, 3, "g = 4\nself.f = 1"), registerCode(path, 0, "print(f)")];
    const second = renderHook(() => useChangedAbove(path, 2));
    const third = renderHook(() => useChangedAbove(path, 3));
    const before = renderHook(() => useChangedAbove(path, 0));
    act(() => paramChanged(path, 1, "f"));
    expect(second.result.current).toBe("f");
    // An attribute of that name is another thing; a block before the parameter's reads the old value as it ran.
    expect(third.result.current).toBeNull();
    expect(before.result.current).toBeNull();
    act(() => ranAgain(path, 2));
    expect(second.result.current).toBeNull();
    gone.forEach((g) => g());
  });
});
