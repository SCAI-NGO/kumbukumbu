// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeApi, json } from "../test/app";
import MarkdownView from "./MarkdownView";

function show(source: string) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <MarkdownView source={source} links={[]} tasksDisabled={false} onToggleTask={vi.fn()} onCreateMissing={vi.fn()} path="/Work/Draft.md" />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(cleanup);

describe("citations in Read mode", () => {
  it("shows each key of a Pandoc citation as a chip and keeps the rest of the group as text", () => {
    show("As shown [see @smith2024, p. 12; @doe2020] and [@lee2019].\n\n`[@code]` and \\[@escaped] and mail me@example.org");
    const paragraph = screen.getByText(/As shown/);
    expect(paragraph).toHaveTextContent("As shown see @smith2024, p. 12; @doe2020 and @lee2019.");
    expect(screen.getAllByRole("button", { name: /^Citation @/ }).map((b) => b.textContent)).toEqual(["@smith2024", "@doe2020", "@lee2019"]);
    expect(screen.getByText("[@code]")).toBeInTheDocument();
    expect(screen.getByText(/\[@escaped\]/)).toBeInTheDocument();
  });

  it("lists the paper's notes, Open in Zotero and Copy citation key", async () => {
    const fetch = fakeApi({ "GET /api/citations/Work": () => json(200, ["/Work/Literature/Smith 2024.md"]) });
    show("See [@smith2024].");
    await userEvent.click(screen.getByRole("button", { name: "Citation @smith2024" }));
    const menu = await screen.findByRole("menu");
    expect(await within(menu).findByRole("menuitem", { name: /Smith 2024/ })).toBeEnabled();
    expect(within(menu).getByRole("menuitem", { name: "Open in Zotero" })).toBeEnabled();
    expect(within(menu).getByRole("menuitem", { name: "Copy citation key" })).toBeEnabled();
    expect(new URL((fetch.mock.calls[0][0] as Request).url).search).toBe("?key=smith2024");
  });

  it("says so, dimmed, when no note carries the key", async () => {
    fakeApi({ "GET /api/citations/Work": () => json(200, []) });
    show("See [@doe2020].");
    await userEvent.click(screen.getByRole("button", { name: "Citation @doe2020" }));
    expect(await screen.findByRole("menuitem", { name: "No note with this citation key" })).toBeDisabled();
  });

  it("keeps a zotero: link and still drops an unknown scheme", () => {
    show("[paper](zotero://select/items/@smith2024) and [other](foo://bar)");
    expect(screen.getByRole("link", { name: "paper" })).toHaveAttribute("href", "zotero://select/items/@smith2024");
    expect(screen.queryByRole("link", { name: "other" })).not.toBeInTheDocument();
    // A refused link stays as its text, not as something that looks clickable and does nothing.
    expect(screen.getByText("other").tagName).toBe("SPAN");
  });

  it("keeps only Zotero's select command, not the scheme's other commands (L10-11)", () => {
    show("[a](zotero://debug) and [b](ZOTERO://select/items/@x) and [c](zotero://selected) and [d](zotero:select/items/@x)");
    expect(screen.queryByRole("link", { name: "a" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "b" })).toHaveAttribute("href", "ZOTERO://select/items/@x");
    expect(screen.queryByRole("link", { name: "c" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "d" })).not.toBeInTheDocument();
  });
});
