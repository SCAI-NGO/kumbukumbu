// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeApi, json } from "../test/app";
import Try, { matchedTerms } from "./Try";

const skill = (name: string, location: string, description = "d") => ({ name, description, location, path: `/${location}/_skills/${name}`, source: null, lastEditor: null, byOther: false, warnings: [], canWrite: true });

const show = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <Try />
      </MemoryRouter>
    </QueryClientProvider>,
  );

const finds = (fetch: ReturnType<typeof fakeApi>) =>
  fetch.mock.calls.map(([r]) => new URL((r as Request).url)).filter((u) => u.pathname === "/api/skills/find").map((u) => u.pathname + u.search);

const live = { createdAt: "2026-11-01T09:00:00Z", lastUsedAt: null, expiresAt: null, revokedAt: null };

const lists = (withoutSkills: string[] = []) => ({
  "GET /api/keys": () =>
    json(200, [
      { id: "k1", name: "claude code", kind: "agent", vaults: { Skills: "read" }, ...live },
      { id: "k2", name: "Obsidian", kind: "obsidian", vaults: {}, ...live },
      { id: "k3", name: "Old key", kind: "agent", vaults: {}, ...live, revokedAt: "2026-11-02T09:00:00Z" },
    ]),
  "GET /api/connections": () =>
    json(200, [
      { id: "c1", name: "Phone", url: "https://x", vaults: { Work: "write" }, actsAs: {}, ...live, state: "connected", reason: null, client: null, publish: [] },
      { id: "c2", name: "Gone app", url: "https://y", vaults: {}, actsAs: {}, ...live, state: "revoked", reason: null, client: null, publish: [] },
    ]),
  "GET /api/skills": () => json(200, { skills: [], withoutSkills }),
  "GET /api/vaults": () => json(200, [{ name: "Skills", notes: 1, canWrite: true, level: "owner", kind: "skills" }]),
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("matchedTerms", () => {
  it("names the request's words found in the skill's name and description, without stop words", () => {
    expect(matchedTerms("make notes of this PDF", skill("ingest-attachments", "system", "Turn PDFs into notes. Use when asked to make notes of a PDF."))).toEqual(["make", "notes", "pdf"]);
    expect(matchedTerms("plot my runs", skill("write-data-science-query", "system", "Plot data"))).toEqual(["plot"]);
    expect(matchedTerms("release post", skill("release-post", "Work", "<b>Writes</b> posts"))).toEqual(["release", "post"]);
    expect(matchedTerms("the a", skill("x", "Work", "the a"))).toEqual([]);
  });
});

describe("Try", () => {
  it("says what it is for", async () => {
    fakeApi(lists());
    show();
    expect(screen.getByText("Type a request the way you'd ask an agent. See which skill it would pick, and why.")).toBeInTheDocument();
  });

  it("shows the top three live, the winner marked, each with its score bar and matched words", async () => {
    const fetch = fakeApi({
      ...lists(),
      "GET /api/skills/find": () =>
        json(200, [
          { rank: 1, score: "0.04", skill: skill("release-post", "Work", "<b>Writes</b> posts") },
          { rank: 2, score: 0.02, skill: skill("changelog", "system", "Keeps a changelog") },
          { rank: 3, score: 0.01, skill: skill("third", "Work") },
          { rank: 4, score: 0.005, skill: skill("fourth", "Work") },
        ]),
    });
    show();
    await userEvent.type(screen.getByLabelText("Request"), "release post");
    const results = await screen.findByRole("list", { name: "Skills that fit" });
    const items = within(results).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(within(items[0]).getByText("release-post")).toBeInTheDocument();
    expect(within(items[0]).getByText("Would pick")).toBeInTheDocument();
    expect(within(items[1]).queryByText("Would pick")).not.toBeInTheDocument();
    expect(within(items[0]).getByText("matched: release, post")).toBeInTheDocument();
    // Matched by its SKILL.md or by meaning: no word of the request in its name or description.
    expect(within(items[1]).getByText("matched by its SKILL.md or by meaning")).toBeInTheDocument();
    expect(within(items[0]).getByRole("meter", { name: "Score" })).toHaveAttribute("aria-valuenow", "100");
    expect(within(items[1]).getByRole("meter", { name: "Score" })).toHaveAttribute("aria-valuenow", "50");
    // The description is text, never markup.
    expect(within(items[0]).getByText("<b>Writes</b> posts")).toBeInTheDocument();
    expect(screen.queryByText("fourth")).not.toBeInTheDocument();
    expect(finds(fetch)).toEqual(["/api/skills/find?q=release%20post"]);
  });

  it("tests as a real key or connection, never a device key or a revoked one", async () => {
    const fetch = fakeApi({ ...lists(), "GET /api/skills/find": () => json(200, []) });
    show();
    const select = await screen.findByLabelText("Test as");
    await screen.findByRole("option", { name: "Phone (app)" });
    expect(within(select).getAllByRole("option").map((o) => o.textContent)).toEqual(["Any agent with all my vaults", "claude code (API key)", "Phone (app)"]);
    await userEvent.type(screen.getByLabelText("Request"), "release post");
    await screen.findByText("No skill fits this request. The agent would work without one.");
    await userEvent.selectOptions(select, "Phone (app)");
    await waitFor(() => expect(finds(fetch)).toContain("/api/skills/find?q=release%20post&as=c1"));
  });

  it("fills the request from an example", async () => {
    const fetch = fakeApi({ ...lists(), "GET /api/skills/find": () => json(200, []) });
    show();
    await userEvent.click(screen.getByRole("button", { name: "make notes of this PDF" }));
    expect(screen.getByLabelText("Request")).toHaveValue("make notes of this PDF");
    await waitFor(() => expect(finds(fetch)).toEqual(["/api/skills/find?q=make%20notes%20of%20this%20PDF"]));
  });

  it("warns when the connection tested as sees no skills", async () => {
    fakeApi({ ...lists(["Phone"]), "GET /api/skills/find": () => json(200, []) });
    show();
    const select = await screen.findByLabelText("Test as");
    await screen.findByRole("option", { name: "Phone (app)" });
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
    await userEvent.selectOptions(select, "Phone (app)");
    const note = await screen.findByRole("note");
    expect(note).toHaveTextContent("Phone can't see your skills: it has no access to the vault Skills.");
    expect(within(note).getByRole("button", { name: "Give it read access…" })).toBeInTheDocument();
  });

  it("waits for the typing to pause before asking", async () => {
    const fetch = fakeApi({ ...lists(), "GET /api/skills/find": () => json(200, []) });
    show();
    await userEvent.type(screen.getByLabelText("Request"), "abc");
    await screen.findByText("No skill fits this request. The agent would work without one.");
    expect(finds(fetch)).toEqual(["/api/skills/find?q=abc"]);
  });
});
