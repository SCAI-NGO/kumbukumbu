// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useOfflineMode } from "../offline/mode";
import { fakeApi, json } from "../test/app";
import MarkdownView from "./MarkdownView";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useOfflineMode.setState({ offline: false });
});

const work = "0123456789abcdef0123456789abcdef";
const home = "fedcba9876543210fedcba9876543210";
const strange = "11111111111111111111111111111111";
const at = (id: string, path: string) => `https://kumbu.example.org/n/${id}/${path}`;
const file = (path: string, extra = {}) => ({ name: path.split("/").at(-1), path, size: 1, kind: "note", mediaType: "text/markdown", ...extra });

function show(source: string, checkpointLink?: (path: string) => string) {
  const queryClient = new QueryClient();
  queryClient.setQueryData(["vaults"], [{ id: work, name: "Work" }, { id: home, name: "Home" }]);
  fakeApi({
    "GET /api/vaults/Work/tree": () =>
      json(200, { root: { name: "Work", path: "/Work", folders: [], notes: [file("/Work/My plan.md"), file("/Work/Schiller.md", { source: true, external: "wikipedia" }), file("/Work/shot.png", { kind: "image" })] } }),
    "GET /api/vaults/Home/tree": () => json(200, { root: { name: "Home", path: "/Home", folders: [], notes: [file("/Home/diary.md"), file("/Home/list.md")] } }),
  });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <MarkdownView source={source} links={[]} tasksDisabled={false} onToggleTask={vi.fn()} onCreateMissing={vi.fn()} path="/Home/diary.md" checkpointLink={checkpointLink} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("a link by web address", () => {
  it("opens the note under the reader's name for its vault, at its heading, and names the vault", async () => {
    show(`See [the plan](${at(work, "My%20plan.md")}#Goals).`);
    const link = await screen.findByRole("link", { name: "the plan" });
    await vi.waitFor(() => expect(screen.getByRole("link", { name: "the plan" })).toHaveAttribute("href", "/notes/Work/My%20plan.md"));
    expect(link).not.toHaveAttribute("target");
    expect(screen.getByRole("link", { name: "the plan" })).toHaveAttribute("data-note-at", JSON.stringify({ heading: "Goals" }));
    expect(screen.getByText("Work")).toBeInTheDocument();
  });

  it("shows a bare address as the note's title", async () => {
    show(at(work, "My%20plan.md"));
    expect(await screen.findByRole("link", { name: "My plan" })).toBeInTheDocument();
  });

  it("doesn't name the vault the note is in", async () => {
    show(at(home, "list.md"));
    expect(await screen.findByRole("link", { name: "list" })).toBeInTheDocument();
    expect(screen.queryByText("Home")).toBeNull();
  });

  it("carries the source's mark of an article", async () => {
    show(`[Schiller](${at(work, "Schiller.md")})`);
    expect(await screen.findByRole("img", { name: "Wikipedia article" })).toBeInTheDocument();
  });

  it("opens a file in the viewer", async () => {
    show(`[shot](${at(work, "shot.png")})`);
    await vi.waitFor(() => expect(screen.getByRole("link", { name: "shot" })).toHaveAttribute("href", "/view/Work/shot.png"));
  });

  it("leaves what isn't there to the address's own page, which follows a move", async () => {
    show(`[old](${at(work, "old.md")}#Goals)`);
    expect(await screen.findByText("Work")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "old" })).toHaveAttribute("href", `/n/${work}/old.md#Goals`);
  });

  it("is any web link to a reader who can't open the vault: nothing says more", () => {
    show(`[theirs](${at(strange, "a.md")}) and ${at(strange, "b.md")}`);
    for (const link of screen.getAllByRole("link")) expect(link).toHaveAttribute("target", "_blank");
    expect(screen.getByRole("link", { name: at(strange, "b.md") })).toHaveAttribute("href", at(strange, "b.md"));
    expect(document.querySelector("p")!.textContent).toBe(`theirs and ${at(strange, "b.md")}`);
  });

  it("is any web link offline, where the device has no copy of the vault", () => {
    useOfflineMode.setState({ offline: true });
    show(`[the plan](${at(work, "My%20plan.md")})`);
    expect(screen.getByRole("link", { name: "the plan" })).toHaveAttribute("target", "_blank");
    expect(screen.queryByText("Work")).toBeNull();
  });

  // The same cases as Kumbu.Core.Tests' VaultLinkTests: both read an address alike.
  it.each([
    ["参照{0}", "plan.md", "plan.md"],
    ["_{0}_", "plan.md", "plan.md"],
    ["(see {0})", "plan(b).md", "plan(b).md"],
    ["[x](<{0}>)", "My Plan.md", "My%20Plan.md"],
    ["[x]({0})", "a(b).md", "a%28b%29.md"],
    ["[x]({0})", "a\\_b.md", "a_b.md"],
  ])("reads %s with %s as the server does", async (line, path, expected) => {
    show(line.replace("{0}", at(work, path)));
    await screen.findByText("Work");
    expect(screen.getByRole("link").getAttribute("href")).toBe(`/n/${work}/${expected.replace("(", "%28").replace(")", "%29")}`);
  });

  it("stays a web link in a checkpoint", () => {
    show(`[the plan](${at(work, "My%20plan.md")})`, (p) => p);
    expect(screen.getByRole("link", { name: "the plan" })).toHaveAttribute("href", at(work, "My%20plan.md"));
  });
});
