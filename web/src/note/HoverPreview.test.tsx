// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeApi, json } from "../test/app";
import { cardAt, REST_MS, useHoverPreview } from "./HoverPreview";

const detail = {
  node: { path: "/Work/plan.md", title: "plan", kind: "note", tags: ["q1"], archived: false, in: 1, out: 2 },
  changed: null,
  created: null,
  createdAtLeast: false,
  firstParagraph: "The plan for the first quarter.",
};

function Linked() {
  const { linkProps, card } = useHoverPreview("/Work/plan.md");
  return (
    <p>
      See{" "}
      <a href="/notes/Work/plan.md" {...linkProps}>
        plan
      </a>
      {card}
    </p>
  );
}

function renderLink() {
  const fetch = fakeApi({ "GET /api/graph/node": () => json(200, detail) });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Linked />
    </QueryClientProvider>,
  );
  return { link: screen.getByRole("link", { name: "plan" }), fetch };
}

// React reads pointerenter and pointerleave from pointerover and pointerout.
const enter = (el: Element, init: object = {}) => fireEvent.pointerOver(el, { pointerType: "mouse", ...init });
const leave = (el: Element) => fireEvent.pointerOut(el, { pointerType: "mouse" });

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the hover preview of a link", () => {
  it("shows the note after the pointer rests half a second, and goes when it leaves", async () => {
    const { link, fetch } = renderLink();
    enter(link);
    act(() => vi.advanceTimersByTime(REST_MS - 50));
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(50));
    const card = screen.getByRole("tooltip");
    expect(link).toHaveAttribute("aria-describedby", card.id);
    expect(await screen.findByText("The plan for the first quarter.")).toBeInTheDocument();
    expect(card).toHaveTextContent("#q1");
    leave(link);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("shows nothing for a pointer that passes over the link", () => {
    const { link, fetch } = renderLink();
    enter(link);
    act(() => vi.advanceTimersByTime(200));
    leave(link);
    act(() => vi.advanceTimersByTime(REST_MS));
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("shows it at once with Ctrl or ⌘ held, and Escape takes it away", () => {
    const { link } = renderLink();
    enter(link, { metaKey: true });
    expect(screen.getByRole("tooltip")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("on a phone, a long press shows it without following the link; the next touch elsewhere takes it away", () => {
    const { link } = renderLink();
    fireEvent.pointerDown(link, { pointerType: "touch" });
    act(() => vi.advanceTimersByTime(REST_MS));
    expect(screen.getByRole("tooltip")).toBeInTheDocument();
    expect(fireEvent.contextMenu(link)).toBe(false);
    fireEvent.pointerUp(link, { pointerType: "touch" });
    expect(fireEvent.click(link)).toBe(false);
    fireEvent.pointerDown(document.body, { pointerType: "touch" });
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("a tap follows the link as before", () => {
    const { link } = renderLink();
    fireEvent.pointerDown(link, { pointerType: "touch" });
    act(() => vi.advanceTimersByTime(100));
    fireEvent.pointerUp(link, { pointerType: "touch" });
    act(() => vi.advanceTimersByTime(REST_MS));
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(fireEvent.click(link)).toBe(true);
  });
});

describe("cardAt", () => {
  it("puts the card below the link, inside the window, and above where there is no room", () => {
    expect(cardAt({ left: 100, top: 50, bottom: 70 }, 1000, 800)).toEqual({ left: 100, top: 78, width: 288 });
    expect(cardAt({ left: 900, top: 50, bottom: 70 }, 1000, 800)).toEqual({ left: 704, top: 78, width: 288 });
    expect(cardAt({ left: 0, top: 700, bottom: 720 }, 1000, 800)).toEqual({ left: 8, bottom: 108, width: 288 });
  });
});
