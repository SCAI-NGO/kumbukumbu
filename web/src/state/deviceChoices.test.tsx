// SPDX-License-Identifier: AGPL-3.0-or-later
// The choices this browser keeps per vault (S8-18): nothing of a discreet vault, a vault's go when it is discreet or
// hidden, and every one goes at the session's end.
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, test } from "vitest";
import { useDiscreet } from "../discreet/state";
import { useDeviceState } from "../queries/deviceState";
import { useTreeOrder } from "../shell/treeOrder";
import { user } from "../test/app";
import { useSession } from "./session";

const stored = () => Object.keys(localStorage).filter((k) => k.startsWith("kumbu.query.") || k.startsWith("kumbu.treeOrder")).sort();

afterEach(() => {
  localStorage.clear();
  useDiscreet.getState().reset();
  useSession.getState().reset();
});

describe("a vault's choices on this device", () => {
  test("a discreet vault's are kept for the page only, never in storage", () => {
    useDiscreet.setState({ revealed: true, names: new Set(["Diary"]), listed: new Set(["Diary"]) });
    const sort = renderHook(() => useDeviceState<string[]>("collapsed:/Diary/Q.md#All", []));
    const order = renderHook(() => useTreeOrder("Diary"));

    act(() => sort.result.current[1](["Anna"]));
    act(() => order.result.current[1]("changed"));

    expect(sort.result.current[0]).toEqual(["Anna"]);
    expect(order.result.current[0]).toBe("changed");
    expect(stored()).toEqual([]);
  });

  test("a vault marked discreet, or hidden again, loses those it had; the others stay", () => {
    localStorage.setItem("kumbu.query.sort:/Diary/Q.md#All", '{"property":"date"}');
    localStorage.setItem("kumbu.treeOrder.Diary", "changed");
    localStorage.setItem("kumbu.query.sort:/Work/Q.md#All", '{"property":"date"}');
    localStorage.setItem("kumbu.treeOrder.Work", "changed");

    useDiscreet.getState().setFromVaults([{ name: "Diary", discreet: true }, { name: "Work" }]);

    expect(stored()).toEqual(["kumbu.query.sort:/Work/Q.md#All", "kumbu.treeOrder.Work"]);
  });

  test("a vault marked discreet loses its share targets and is no longer the capture vault; the others stay", () => {
    localStorage.setItem("kumbu.capture.targets", JSON.stringify({ Diary: ["A.md"], Work: ["B.md"] }));
    localStorage.setItem("kumbu.capture.vault", JSON.stringify("Diary"));

    useDiscreet.getState().setFromVaults([{ name: "Diary", discreet: true }, { name: "Work" }]);

    expect(JSON.parse(localStorage.getItem("kumbu.capture.targets")!)).toEqual({ Work: ["B.md"] });
    expect(localStorage.getItem("kumbu.capture.vault")).toBeNull();
  });

  test("a group opened again leaves no key behind", () => {
    const collapsed = renderHook(() => useDeviceState<string[]>("collapsed:/Work/Q.md#All", []));
    act(() => collapsed.result.current[1](["Anna"]));
    expect(stored()).toEqual(["kumbu.query.collapsed:/Work/Q.md#All"]);
    act(() => collapsed.result.current[1]([]));
    expect(stored()).toEqual([]);
  });

  test("every vault's go when the session ends", () => {
    useSession.getState().signedIn({ user, previousSignInAt: null });
    localStorage.setItem("kumbu.query.shown:/Work/Q.md#All", '"chart"');
    localStorage.setItem("kumbu.treeOrder.Work", "changed");
    localStorage.setItem("kumbu.treeOrder", "changed");
    localStorage.setItem("kumbu.lastNote.abc", "/Work/a.md");

    useSession.getState().signOut();

    expect(stored()).toEqual([]);
    expect(localStorage.getItem("kumbu.lastNote.abc")).toBe("/Work/a.md");
  });
});
