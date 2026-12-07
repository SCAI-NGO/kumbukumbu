// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeApi, json } from "../test/app";
import MarkdownView from "./MarkdownView";
import type { LinkView } from "./wikiLinks";

const SALES = "/Work/Sales.md";
const TABLE = [
  "<!-- kumbu:table",
  "chart:",
  "  type: line",
  "  title: Per month",
  "  x: Month",
  "  series:",
  "    Sales: \"#257de0\"",
  "-->",
  "| Month | Sales | Cost |",
  "| --- | --- | --- |",
  "| Jan | 10 | 4 |",
  "| Feb | 12 | 5 |",
  "",
  "^q3",
].join("\n");

const embed = (line: number, raw: string, path: string | null = SALES): LinkView => ({ line, raw, target: "Sales", kind: path ? "note" : "not_found", path, candidates: [] });

function show(source: string, links: LinkView[], path = "/Work/Report.md") {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <MarkdownView source={source} links={links} tasksDisabled={false} onToggleTask={vi.fn()} onCreateMissing={vi.fn()} path={path} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const note = (content: string, path = SALES) => () => json(200, { path, content, version: "v1", lastWriter: "ada", lastWriteAt: "2026-12-07T09:00:00Z" });
const version = (path = SALES) => () => json(200, { path, version: "v1", lastWriter: "ada", lastWriteAt: "2026-12-07T09:00:00Z" });

afterEach(cleanup);

describe("an embedded chart", () => {
  it("draws the table's own chart, and the comment shows nothing", async () => {
    fakeApi({ [`GET /api/notes${SALES}`]: note(TABLE), [`GET /api/version${SALES}`]: version() });
    show("Intro\n\n<!-- kumbu:chart -->\n![[Sales#^q3]]\n", [embed(4, "![[Sales#^q3]]")]);
    const card = await screen.findByRole("region", { name: "Chart: Sales › ^q3" });
    const picture = await within(card).findByRole("img", { name: "Per month" });
    expect(picture.getAttribute("aria-description")).toMatch(/Line chart of Sales by Month/);
    expect(screen.queryByText(/kumbu:chart/)).toBeNull();
    expect(within(card).getByRole("link", { name: /Sales › \^q3/ })).toHaveAttribute("href", expect.stringContaining("Sales"));
  });

  it("draws anew when the table's note changes elsewhere", async () => {
    let reads = 0;
    fakeApi({
      [`GET /api/notes${SALES}`]: () =>
        reads++ === 0
          ? note(TABLE)()
          : json(200, { path: SALES, content: TABLE.replace("title: Per month", "title: Updated"), version: "v2", lastWriter: "ada", lastWriteAt: "2026-12-07T10:00:00Z" }),
      [`GET /api/version${SALES}`]: () => json(200, { path: SALES, version: "v2", lastWriter: "ada", lastWriteAt: "2026-12-07T10:00:00Z" }),
    });
    show("<!-- kumbu:chart -->\n![[Sales#^q3]]\n", [embed(2, "![[Sales#^q3]]")]);
    expect(await screen.findByRole("img", { name: "Updated" })).toBeInTheDocument();
  });

  it("draws a view of its own from the comment's keys", async () => {
    fakeApi({ [`GET /api/notes${SALES}`]: note(TABLE), [`GET /api/version${SALES}`]: version() });
    show("<!-- kumbu:chart\ntype: pie\ntitle: Cost share\nx: Month\nseries:\n  Cost: \"\"\n-->\n![[Sales#^q3]]\n", [embed(8, "![[Sales#^q3]]")]);
    const picture = await screen.findByRole("img", { name: "Cost share" });
    expect(picture.getAttribute("aria-description")).toMatch(/Pie chart of Cost/);
  });

  it("draws a table of the note shown, without reading its changes itself", async () => {
    const own = "/Work/Report.md";
    fakeApi({ [`GET /api/notes${own}`]: note(TABLE, own) });
    show(`${TABLE}\n\n<!-- kumbu:chart -->\n![[#^q3]]\n`, [embed(17, "![[#^q3]]", own)], own);
    expect(await screen.findByRole("img", { name: "Per month" })).toBeInTheDocument();
  });

  it("says why where the note has no table with the id", async () => {
    fakeApi({ [`GET /api/notes${SALES}`]: note("Just text. ^q3\n"), [`GET /api/version${SALES}`]: version() });
    show("<!-- kumbu:chart -->\n![[Sales#^q3]]\n", [embed(2, "![[Sales#^q3]]")]);
    expect(await screen.findByText("Sales has no table with the block id ^q3.")).toBeInTheDocument();
  });

  it("asks for a block id where the embed names none", async () => {
    fakeApi({ [`GET /api/notes${SALES}`]: note(TABLE), [`GET /api/version${SALES}`]: version() });
    show("<!-- kumbu:chart -->\n![[Sales]]\n", [embed(2, "![[Sales]]")]);
    expect(await screen.findByText("A chart names its table by the table's block id, as in ![[Sales#^id]].")).toBeInTheDocument();
  });

  it("shows only that the note can't be read, never its table", async () => {
    fakeApi({ [`GET /api/notes${SALES}`]: () => json(403, { error: "forbidden" }) });
    show("<!-- kumbu:chart -->\n![[Sales#^q3]]\n", [embed(2, "![[Sales#^q3]]")]);
    const card = await screen.findByRole("region", { name: "Chart: Sales › ^q3" });
    await waitFor(() => expect(within(card).queryByText("Loading …")).toBeNull());
    expect(card.querySelector("p")?.textContent).not.toBe("");
    expect(within(card).queryByRole("img")).toBeNull();
    expect(card.textContent).not.toMatch(/Jan|Feb/);
  });

  it("leaves an embed without a chart comment an embedded note", async () => {
    fakeApi({ [`GET /api/notes${SALES}`]: note(TABLE), [`GET /api/links${SALES}`]: () => json(200, []) });
    show("<!-- a remark -->\n![[Sales#^q3]]\n", [embed(2, "![[Sales#^q3]]")]);
    expect(await screen.findByRole("region", { name: "Embedded: Sales › ^q3" })).toBeInTheDocument();
  });

  it("stays a link inside an embedded note", () => {
    render(
      <MemoryRouter>
        <MarkdownView source={"<!-- kumbu:chart -->\n![[Sales#^q3]]\n"} links={[embed(2, "![[Sales#^q3]]")]} tasksDisabled onToggleTask={vi.fn()} onCreateMissing={vi.fn()} nested />
      </MemoryRouter>,
    );
    expect(screen.queryByRole("region")).toBeNull();
    expect(screen.getByRole("link", { name: "Sales › ^q3" })).toBeInTheDocument();
  });
});
