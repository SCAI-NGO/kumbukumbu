// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { CellView } from "./cells";
import type { Cell } from "./contract";

afterEach(cleanup);

const show = (cell: Cell) => render(<MemoryRouter><CellView cell={cell} /></MemoryRouter>);

describe("CellView", () => {
  it("writes text as text, never as Markdown or HTML", () => {
    const { container } = show({ t: "text", v: "<b>**bold**</b>" });
    expect(container.textContent).toBe("<b>**bold**</b>");
    expect(container.querySelector("b, strong")).toBeNull();
  });

  it("names a checkbox in words", () => {
    show({ t: "checkbox", v: true });
    expect(screen.getByRole("img", { name: "Yes" })).toHaveTextContent("✓");
  });

  it("shows three chips of a list, then +n, which a screen reader hears in full", () => {
    const v: Cell[] = ["photos", "archive", "family", "home"].map((s) => ({ t: "text", v: s }));
    const { container } = show({ t: "list", v });
    expect(container).toHaveTextContent("photosarchivefamily+1 more: home");
  });

  it("shows a link as a wikilink, a link to nothing as its dashed name", () => {
    show({ t: "link", path: "/Work/Plan.md", display: null, resolved: true });
    expect(screen.getByRole("link", { name: "Plan" })).toBeInTheDocument();
    cleanup();
    show({ t: "link", path: "/Work/Gone.md", display: null, resolved: false });
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByText("Gone")).toBeInTheDocument();
  });

  it("shows a date in the reader's format and the raw value on a tap", async () => {
    show({ t: "date", v: "2026-12-14", time: false });
    const time = screen.getByTitle("2026-12-14");
    expect(time).toHaveAttribute("datetime", "2026-12-14");
    await userEvent.click(time);
    expect(time).toHaveTextContent("2026-12-14");
  });

  it("opens an object on a tap", async () => {
    show({ t: "object", v: [["a", { t: "number", v: 1 }]] });
    const button = screen.getByRole("button", { name: "Object, 1 key" });
    expect(button).toHaveTextContent("{…}");
    await userEvent.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(button).toHaveTextContent("{a: 1}");
  });

  it("shows a duration in words and a regex as code", () => {
    const { container } = show({ t: "duration", months: 0, days: 0, ms: 90_000 });
    expect(container).toHaveTextContent("1 minute 30 seconds");
    cleanup();
    show({ t: "regex", v: "/a+/" });
    expect(screen.getByText("/a+/").tagName).toBe("CODE");
  });
});
