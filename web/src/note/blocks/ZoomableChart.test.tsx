// SPDX-License-Identifier: AGPL-3.0-or-later
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePrinting } from "../../print/printing";
import type { Plot } from "./chartData";
import { ZoomableChart } from "./ZoomableChart";

const plot: Plot = {
  type: "xy",
  title: "Run",
  x: { name: "t", format: "" },
  series: [{ name: "T", colour: "#257de0", format: "", points: Array.from({ length: 101 }, (_, i) => [i, i % 10] as [number, number]) }],
};

/** The drawn picture at its own size on the screen, so a client x is a picture x. */
function layOut() {
  vi.spyOn(SVGElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 720, height: 420, right: 720, bottom: 420, x: 0, y: 0, toJSON: () => ({}) });
}

const picture = () => screen.getByRole("img");
const area = () => picture().querySelector("[data-plot]")!;
const at = (value: number) => {
  const a = area();
  const [from, to, left, right] = ["data-from", "data-to", "data-left", "data-right"].map((n) => Number(a.getAttribute(n)));
  return left + ((value - from) / (to - from)) * (right - left);
};

function dragAcross(fromValue: number, toValue: number) {
  const [a, b] = [at(fromValue), at(toValue)];
  fireEvent.pointerDown(picture(), { pointerType: "mouse", button: 0, clientX: a, pointerId: 1 });
  fireEvent.pointerMove(picture(), { pointerType: "mouse", clientX: b, pointerId: 1 });
  fireEvent.pointerUp(picture(), { pointerType: "mouse", clientX: b, pointerId: 1 });
}

beforeEach(() => {
  localStorage.clear();
  layOut();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  usePrinting.setState({ printing: false });
});

describe("a chart that zooms (ADR 0140)", () => {
  it("zooms to the x range dragged across, and Reset zoom shows all of it again", () => {
    render(<ZoomableChart plot={plot} locale="en" />);
    expect(screen.queryByRole("button", { name: "Reset zoom" })).toBeNull();
    dragAcross(20, 40);
    expect(Number(area().getAttribute("data-from"))).toBeCloseTo(20, 0);
    expect(Number(area().getAttribute("data-to"))).toBeCloseTo(40, 0);
    fireEvent.click(screen.getByRole("button", { name: "Reset zoom" }));
    expect(Number(area().getAttribute("data-to"))).toBeGreaterThanOrEqual(100);
  });

  it("takes a short drag for a click, and a double-click back to the whole chart", () => {
    render(<ZoomableChart plot={plot} locale="en" />);
    dragAcross(20, 20.5);
    expect(screen.queryByRole("button", { name: "Reset zoom" })).toBeNull();
    dragAcross(20, 40);
    fireEvent.doubleClick(picture());
    expect(screen.queryByRole("button", { name: "Reset zoom" })).toBeNull();
  });

  it("keeps the zoom on this device by its key, and prints the whole chart", () => {
    const { unmount } = render(<ZoomableChart plot={plot} locale="en" zoomKey="chart:/Work/Run.md#^t1~x" />);
    dragAcross(20, 40);
    unmount();
    render(<ZoomableChart plot={plot} locale="en" zoomKey="chart:/Work/Run.md#^t1~x" />);
    expect(Number(area().getAttribute("data-from"))).toBeCloseTo(20, 0);
    act(() => usePrinting.setState({ printing: true }));
    expect(Number(area().getAttribute("data-to"))).toBeGreaterThanOrEqual(100);
    expect(screen.queryByRole("button", { name: "Reset zoom" })).toBeNull();
  });

  it("doesn't zoom a bar chart", () => {
    const bars: Plot = { type: "bar", title: "", x: { name: "k", format: "" }, categories: ["a", "b", "c"], series: [{ name: "n", colour: "#257de0", format: "", values: [1, 2, 3] }] };
    render(<ZoomableChart plot={bars} locale="en" />);
    dragAcross(0, 2);
    expect(screen.queryByRole("button", { name: "Reset zoom" })).toBeNull();
  });
});
