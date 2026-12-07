// SPDX-License-Identifier: AGPL-3.0-or-later
import "fake-indexeddb/auto";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useSession.getState().reset();
  useEditor.getState().reset();
});

type Body = Record<string, unknown>;

/** One note with the tag in its frontmatter (a merge drops the second item) and its text; a plan per preview. */
function previewOf(body: Body, n: number) {
  const to = String(body.to);
  return {
    notes: [
      {
        path: "/Work/kumbu.md",
        version: "v1",
        lines: [
          { line: 3, before: "  - research", after: `  - ${to}` },
          { line: 4, before: "  - study", after: null },
          { line: 7, before: "Notes #research/x", after: `Notes #${to}/x` },
        ],
      },
    ],
    total: 2,
    leftOut: [{ path: "/Work/Board/Board.md", reason: "structural" }],
    plan: `plan-${n}`,
  };
}

function api(apply: (body: Body) => Response = () => json(200, { renamed: 2, versions: [{ path: "/Work/kumbu.md", version: "v2" }] })) {
  const previews: Body[] = [];
  const applied: Body[] = [];
  let tagLists = 0;
  fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [{ name: "Work", notes: 3 }]),
    "GET /api/vaults/Work/tree": () => json(200, { damaged: 0, root: { name: "Work", path: "/Work", folders: [], notes: [] } }),
    "GET /api/notes/*": (r) =>
      json(200, {
        path: decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length)),
        content: "# Inbox\n\ntext\n",
        version: "v1",
        lastWriter: "ada",
        lastWriteAt: "2026-10-25T09:00:00Z",
      }),
    "GET /api/links/*": () => json(200, []),
    "GET /api/backlinks/*": () => json(200, []),
    "GET /api/changes": () => json(200, []),
    "GET /api/search": () => json(200, { results: [], notIndexed: 0, notice: null }),
    "GET /api/tags": () => (tagLists++, json(200, [{ tag: "research", count: 2 }, { tag: "study", count: 1 }])),
    "GET /api/tags/notes": () => json(200, [{ path: "/Work/kumbu.md", line: 3, text: "  - research", tag: "research" }]),
    "POST /api/tags/rename/preview": async (r) => {
      const body = (await r.json()) as Body;
      previews.push(body);
      return json(200, previewOf(body, previews.length));
    },
    "POST /api/tags/rename": async (r) => {
      const body = (await r.json()) as Body;
      applied.push(body);
      return apply(body);
    },
  });
  return { previews, applied, tagLists: () => tagLists };
}

const sheet = () => screen.getByRole("dialog", { name: "Search" });
const dialog = () => screen.getByRole("dialog", { name: "Rename #research" });
const nameField = () => within(dialog()).getByRole("textbox", { name: "New name" });

async function openSheet() {
  renderApp("/notes/Work/inbox.md");
  await userEvent.click(await screen.findByRole("button", { name: /^Search/ }));
  return screen.findByRole("dialog", { name: "Search" });
}

async function renameFromList() {
  await openSheet();
  const tags = await within(sheet()).findByRole("region", { name: "Tags" });
  await userEvent.click(within(tags).getByRole("button", { name: "Rename #research…" }));
  return screen.findByRole("dialog", { name: "Rename #research" });
}

describe("rename a tag", () => {
  it("offers Rename… on each tag of the list, in the vault open, and previews every changed line by note", async () => {
    const { previews } = api();
    await renameFromList();
    expect(within(dialog()).getByText(/In vault Work/)).toBeInTheDocument();
    expect(nameField()).toHaveValue("research");

    await userEvent.clear(nameField());
    await userEvent.type(nameField(), "study");

    const lines = await within(dialog()).findByRole("list", { name: "/Work/kumbu.md" });
    expect(previews.at(-1)).toEqual({ path: "/Work", from: "research", to: "study" });
    expect(within(lines).getAllByRole("listitem").map((l) => l.getAttribute("aria-label"))).toEqual([
      "Line 3: “  - research” becomes “  - study”",
      "Line 4: “  - study” goes, the list holds the tag already",
      "Line 7: “Notes #research/x” becomes “Notes #study/x”",
    ]);
    expect(within(dialog()).getByRole("status")).toHaveTextContent("2 tags in 1 note");
    expect(within(dialog()).getByText(/#study exists already/)).toBeInTheDocument();
    expect(within(dialog()).getByText(/\/Work\/Board\/Board\.md/).closest("li")).toHaveTextContent("/Work/Board/Board.md: only those who may maintain the vault");
  });

  it("renames with the preview's plan, says so, and reads the tags and the vault's notes again", async () => {
    const { applied, tagLists } = api();
    await renameFromList();
    await userEvent.clear(nameField());
    await userEvent.type(nameField(), "study");
    await within(dialog()).findByRole("list", { name: "/Work/kumbu.md" });
    const listed = tagLists();

    await userEvent.click(within(dialog()).getByRole("button", { name: "Rename" }));

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Rename #research" })).toBeNull());
    expect(applied).toEqual([{ path: "/Work", from: "research", to: "study", plan: "plan-1" }]);
    expect(await screen.findByText("Renamed 2 tags in 1 note")).toBeInTheDocument();
    await waitFor(() => expect(tagLists()).toBeGreaterThan(listed));
  });

  it("says when a note changed since the preview, and previews again", async () => {
    let first = true;
    const { previews, applied } = api(() => {
      if (!first) return json(200, { renamed: 2, versions: [] });
      first = false;
      return json(409, { error: "nothing was renamed: /Work/kumbu.md changed since the preview; preview again", changed: ["/Work/kumbu.md"] });
    });
    await renameFromList();
    await userEvent.clear(nameField());
    await userEvent.type(nameField(), "study");
    await within(dialog()).findByRole("list", { name: "/Work/kumbu.md" });

    await userEvent.click(within(dialog()).getByRole("button", { name: "Rename" }));

    expect(await within(dialog()).findByRole("alert")).toHaveTextContent("Nothing was renamed: /Work/kumbu.md changed since the preview. Here is the preview again.");
    await waitFor(() => expect(previews.length).toBe(2));
    await waitFor(() => expect(within(dialog()).getByRole("button", { name: "Rename" })).toBeEnabled());
    await userEvent.click(within(dialog()).getByRole("button", { name: "Rename" }));
    await waitFor(() => expect(applied.at(-1)?.plan).toBe("plan-2"));
  });

  it("asks for a name that can be a tag before it previews", async () => {
    const { previews } = api();
    await renameFromList();
    await userEvent.clear(nameField());
    await userEvent.type(nameField(), "two words");

    expect(within(dialog()).getByText("A tag is letters, digits, _, - and / without spaces, and not only digits.")).toBeInTheDocument();
    expect(within(dialog()).getByRole("button", { name: "Rename" })).toBeDisabled();
    expect(previews).toEqual([]);
  });

  it("offers Rename tag… above a picked tag's notes, and the listing follows the new name", async () => {
    api();
    await openSheet();
    const tags = await within(sheet()).findByRole("region", { name: "Tags" });
    await userEvent.click(within(tags).getByRole("button", { name: /^#research/ }));

    await userEvent.click(await within(sheet()).findByRole("button", { name: "Rename tag…" }));
    await userEvent.clear(nameField());
    await userEvent.type(nameField(), "study");
    await within(dialog()).findByRole("list", { name: "/Work/kumbu.md" });
    await userEvent.click(within(dialog()).getByRole("button", { name: "Rename" }));

    await waitFor(() => expect(useEditor.getState().searchTag).toBe("study"));
  });
});
