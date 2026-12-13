// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { components } from "../api/schema";
import { fakeApi, json } from "../test/app";
import { resetFolds } from "./sectionFolds";
import SidePanel from "./SidePanel";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
  resetFolds();
});

const PLAN = "/Work/projects/plan.md";
const text = ["# Plan", "", "Why we do it.", "## Goals", "", "- one", "## Risks", "", "None yet."].join("\n");

const roadmap: components["schemas"]["BacklinkView"][] = [{ path: "/Work/projects/roadmap.md", line: 3, text: "See [[plan]]", ambiguous: false }];

function show(props: Partial<Parameters<typeof SidePanel>[0]> = {}, backlinks = roadmap) {
  fakeApi({ "GET /api/backlinks/*": () => json(200, backlinks) });
  const onJump = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <SidePanel path={PLAN} text={text} currentLine={1} onJump={onJump} {...props} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return onJump;
}

const outlineTab = () => userEvent.click(screen.getByRole("tab", { name: "Outline" }));

describe("side panel", () => {
  it("has the tabs Links and Outline, Links first and chosen", () => {
    show();
    const tabs = within(screen.getByRole("tablist")).getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual(["Links", "Outline"]);
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");
    expect(tabs[1]).toHaveAttribute("aria-selected", "false");
    expect(screen.getByRole("tabpanel")).toHaveAccessibleName("Links");
  });

  it("shows the note's backlinks and its unlinked mentions under Links", async () => {
    show();
    const panel = screen.getByRole("tabpanel", { name: "Links" });
    expect(await within(panel).findByRole("region", { name: "Linked from" })).toHaveTextContent("roadmap");
    expect(within(panel).getByRole("button", { name: "Unlinked mentions" })).toBeInTheDocument();
  });

  it("marks a backlink from an article with its source's W, and one from her own note not", async () => {
    show({}, [...roadmap, { path: "/Work/Friedrich Schiller.md", line: 5, text: "[[plan]]", ambiguous: false, external: "wikipedia" }]);
    const region = await screen.findByRole("region", { name: "Linked from" });
    const article = within(region).getByRole("button", { name: /Friedrich Schiller/ });
    expect(within(article).getByRole("img", { name: "Wikipedia article" })).toHaveTextContent("W");
    expect(within(within(region).getByRole("button", { name: /roadmap/ })).queryByRole("img")).toBeNull();
  });

  it("moves along the tabs with the arrow keys, the focus with it", async () => {
    show();
    screen.getByRole("tab", { name: "Links" }).focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Outline" })).toHaveFocus();
    expect(screen.getByRole("tab", { name: "Outline" })).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Links" })).toHaveFocus();
  });

  it("wraps round with ArrowLeft, and goes to the first and last tab with Home and End", async () => {
    show();
    const links = screen.getByRole("tab", { name: "Links" });
    const outlineTab = screen.getByRole("tab", { name: "Outline" });
    links.focus();
    await userEvent.keyboard("{ArrowLeft}");
    expect(outlineTab).toHaveFocus();
    expect(outlineTab).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{Home}");
    expect(links).toHaveFocus();
    expect(links).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{End}");
    expect(outlineTab).toHaveFocus();
    expect(outlineTab).toHaveAttribute("aria-selected", "true");
    expect(links).toHaveAttribute("aria-selected", "false");
  });

  it("is named by the panel alone: the tab list carries no name of its own", () => {
    show();
    expect(screen.getByRole("tablist")).not.toHaveAttribute("aria-label");
  });

  it("takes the gap and the rule above Linked from for the note's bottom only", async () => {
    show();
    const linked = await screen.findByRole("region", { name: "Linked from" });
    expect(linked).not.toHaveClass("mt-[1.875rem]");
    expect(linked).not.toHaveClass("border-t");
  });

  it("takes the gap and the rule above the unlinked mentions for the note's bottom only, without links to the note", async () => {
    show({}, []);
    const mentions = screen.getByRole("region", { name: "Unlinked mentions" });
    expect(mentions).not.toHaveClass("mt-[1.875rem]");
    expect(mentions).not.toHaveClass("border-t");
  });

  it("lists the headings of the text it is given under Outline", async () => {
    show();
    await outlineTab();
    const panel = screen.getByRole("tabpanel", { name: "Outline" });
    expect(within(panel).getAllByRole("button").map((b) => b.textContent)).toEqual(["Plan", "Goals", "Risks"]);
  });

  it("marks the heading the reader is in: the last one at or above the current line", async () => {
    show({ currentLine: 6 });
    await outlineTab();
    expect(screen.getByRole("button", { name: "Goals" })).toHaveAttribute("aria-current", "location");
    expect(screen.getByRole("button", { name: "Plan" })).not.toHaveAttribute("aria-current");
    expect(screen.getByRole("button", { name: "Risks" })).not.toHaveAttribute("aria-current");
  });

  it("marks the heading on the current line itself, and none above the first", async () => {
    show({ text: `Intro\n\n${text}`, currentLine: 1 });
    await outlineTab();
    expect(screen.getByRole("tabpanel", { name: "Outline" }).querySelector("[aria-current]")).toBeNull();
    cleanup();
    show({ currentLine: 7 });
    await outlineTab();
    expect(screen.getByRole("button", { name: "Risks" })).toHaveAttribute("aria-current", "location");
  });

  it("says so when the note has no headings", async () => {
    show({ text: "Just a line." });
    await outlineTab();
    expect(screen.getByRole("tabpanel", { name: "Outline" })).toHaveTextContent("This note has no headings.");
  });

  it("takes no front matter for a heading, and counts its lines", async () => {
    show({ text: "---\ntitle: Plan\n---\nNo headings here." });
    await outlineTab();
    expect(screen.getByRole("tabpanel", { name: "Outline" })).toHaveTextContent("This note has no headings.");
    cleanup();
    const onJump = show({ text: "---\ntitle: Plan\n---\n## Goals" });
    await outlineTab();
    await userEvent.click(screen.getByRole("button", { name: "Goals" }));
    expect(onJump).toHaveBeenCalledWith(4);
  });

  it("jumps to a heading's line when it is clicked", async () => {
    const onJump = show();
    await outlineTab();
    await userEvent.click(screen.getByRole("button", { name: "Risks" }));
    expect(onJump).toHaveBeenCalledWith(7);
  });

  it("opens on the tab last chosen", async () => {
    show();
    await outlineTab();
    cleanup();
    show();
    expect(screen.getByRole("tab", { name: "Outline" })).toHaveAttribute("aria-selected", "true");
  });
});

describe("the side panel's width", () => {
  const storageKey = "kumbu.sidePanelWidth";
  const handle = () => screen.getByRole("separator", { name: "Resize the side panel" });
  const widthOf = () => screen.getByRole("complementary", { name: "Side panel" }).style.getPropertyValue("--side-panel-width");

  it("starts at the default and widens with the left arrow, the handle being on its left edge", async () => {
    window.innerWidth = 1440;
    show();
    expect(handle()).toHaveAttribute("aria-valuemin", "240");
    expect(handle()).toHaveAttribute("aria-valuemax", "480");
    expect(handle()).toHaveAttribute("aria-valuenow", "300");
    expect(widthOf()).toBe("300px");

    act(() => handle().focus());
    await userEvent.keyboard("{ArrowLeft}");
    expect(handle()).toHaveAttribute("aria-valuenow", "316");
    expect(widthOf()).toBe("316px");
    await userEvent.keyboard("{ArrowRight}{ArrowRight}");
    expect(handle()).toHaveAttribute("aria-valuenow", "284");
    await userEvent.keyboard("{Home}{ArrowRight}");
    expect(handle()).toHaveAttribute("aria-valuenow", "240");
    await userEvent.keyboard("{End}");
    expect(handle()).toHaveAttribute("aria-valuenow", "480");
    expect(localStorage.getItem(storageKey)).toBe("480");
  });

  it("allows a third of the viewport at most", () => {
    window.innerWidth = 1280;
    show();
    expect(handle()).toHaveAttribute("aria-valuemax", "426");
  });

  it("widens when dragged left, stores the width when the drag ends and resets on a double click", async () => {
    window.innerWidth = 1440;
    show();
    fireEvent.pointerDown(handle(), { button: 0, clientX: 1000, pointerId: 1 });
    fireEvent.pointerMove(handle(), { clientX: 900, pointerId: 1 });
    expect(handle()).toHaveAttribute("aria-valuenow", "400");
    expect(localStorage.getItem(storageKey)).toBeNull();
    fireEvent.pointerUp(handle(), { pointerId: 1 });
    expect(localStorage.getItem(storageKey)).toBe("400");
    cleanup();

    show();
    expect(handle()).toHaveAttribute("aria-valuenow", "400");
    await userEvent.dblClick(handle());
    expect(handle()).toHaveAttribute("aria-valuenow", "300");
    expect(localStorage.getItem(storageKey)).toBeNull();
  });

  it("marks a folded section in the outline, and opens it for a jump to a heading inside (W7)", async () => {
    const nested = ["# Plan", "", "## Goals", "", "### Detail", "", "x"].join("\n");
    localStorage.setItem(`kumbu.query.fold:${PLAN}`, JSON.stringify(["2:Goals"]));
    const onJump = show({ text: nested });
    await outlineTab();
    expect(screen.getByRole("button", { name: "Goals (folded)" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Detail" }));
    expect(onJump).toHaveBeenCalledWith(5);
    expect(screen.getByRole("button", { name: "Goals" })).toBeInTheDocument();
    expect(localStorage.getItem(`kumbu.query.fold:${PLAN}`)).toBeNull();
  });
});
