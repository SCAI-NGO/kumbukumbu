// SPDX-License-Identifier: AGPL-3.0-or-later
import "fake-indexeddb/auto";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useOfflineMode } from "../offline/mode";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
  useOfflineMode.setState({ offline: false });
  useSession.getState().reset();
  useEditor.getState().reset();
});

type Body = Record<string, unknown>;

const match = (line: number, lineText: string, start: number, end: number, replacement: string) => ({ line, lineText, start, end, replacement });

/** Two notes with "old" in them; a plan and a link warning only once a replacement is sent. */
function previewOf(body: Body, n: number) {
  const replacing = body.replace != null;
  const by = replacing ? String(body.replace) : "old";
  return {
    notes: [
      {
        path: "/Work/a.md",
        version: "va",
        matches: [match(3, "the old plan", 4, 7, by)],
      },
      {
        path: "/Work/Projects/b.md",
        version: "vb",
        matches: [match(1, "old", 0, 3, by)],
      },
    ],
    total: 2,
    linkWarnings: replacing ? ["[[old]] in /Work/a.md would no longer link"] : [],
    namedAfter: [],
    plan: replacing ? `plan-${n}` : null,
  };
}

function api(apply: (body: Body) => Response = () => json(200, { replaced: 12, notes: 4, versions: [] })) {
  const previews: Body[] = [];
  const applied: Body[] = [];
  fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () =>
      json(200, [
        { name: "Work", notes: 3 },
        { name: "Home", notes: 1 },
      ]),
    "GET /api/vaults/Work/tree": () =>
      json(200, {
        damaged: 0,
        root: { name: "Work", path: "/Work", folders: [], notes: [] },
      }),
    "GET /api/vaults/Home/tree": () =>
      json(200, {
        damaged: 0,
        root: { name: "Home", path: "/Home", folders: [], notes: [] },
      }),
    "GET /api/notes/*": (r) =>
      json(200, {
        path: decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length)),
        content: "# Plan\n\ntext\n",
        version: "v1",
        lastWriter: "ada",
        lastWriteAt: "2026-10-25T09:00:00Z",
      }),
    "GET /api/links/*": () => json(200, []),
    "GET /api/backlinks/*": () => json(200, []),
    "GET /api/changes": () => json(200, []),
    "GET /api/search": () => json(200, { results: [], notIndexed: 0, notice: null }),
    "POST /api/replace/preview": async (r) => {
      const body = (await r.json()) as Body;
      previews.push(body);
      return json(200, previewOf(body, previews.length));
    },
    "POST /api/replace": async (r) => {
      const body = (await r.json()) as Body;
      applied.push(body);
      return apply(body);
    },
  });
  return { previews, applied };
}

const sheet = () => screen.getByRole("dialog", { name: "Search" });
const findField = () => within(sheet()).getByRole("searchbox", { name: "Find" });
const replaceField = () => within(sheet()).getByRole("textbox", { name: "Replace with" });
const pressFindVault = () => userEvent.keyboard("{Control>}{Shift>}F{/Shift}{/Control}");

async function openText(path = "/notes/Work/Projects/plan.md") {
  renderApp(path);
  await screen.findByRole("heading", { name: "plan" });
  await pressFindVault();
  return screen.findByRole("dialog", { name: "Search" });
}

/** Find "old", replace it with "new", and wait for the preview with its plan. */
async function replacing() {
  await openText();
  await userEvent.type(findField(), "old");
  await userEvent.click(within(sheet()).getByRole("button", { name: "Replace" }));
  await userEvent.type(replaceField(), "new");
  await within(sheet()).findByRole("checkbox", { name: "/Work/a.md" });
}

describe("find and replace across a vault", () => {
  it("Ctrl+Shift+F opens the sheet in Text mode with the open note's vault", async () => {
    api();
    await openText();
    const chips = within(sheet()).getByRole("group", { name: "Search mode" });
    expect(within(chips).getByRole("button", { name: "Text" })).toHaveAttribute("aria-pressed", "true");
    const scope = within(sheet()).getByRole<HTMLSelectElement>("combobox", {
      name: "In",
    });
    expect(scope).toHaveValue("/Work");
    // The vault, the note's folder, then the other vaults.
    expect([...scope.options].map((o) => o.value)).toEqual(["/Work", "/Work/Projects", "/Home"]);
    expect(findField()).toHaveFocus();
  });

  it("Ctrl+Shift+F works from Write mode too, past the find bar's keys", async () => {
    api();
    renderApp("/notes/Work/Projects/plan.md");
    await screen.findByRole("heading", { name: "plan" });
    await act(() => useEditor.getState().setMode("write"));
    (await screen.findByRole("textbox", { name: "Markdown source" })).focus();
    await pressFindVault();
    await screen.findByRole("dialog", { name: "Search" });
    expect(useEditor.getState().searchMode).toBe("text");
    expect(screen.queryByRole("search", { name: "Find in note" })).toBeNull();
  });

  it("Esc closes Text mode and gives the focus back where it came from", async () => {
    api();
    renderApp("/notes/Work/Projects/plan.md");
    await screen.findByRole("heading", { name: "plan" });
    await act(() => useEditor.getState().setMode("write"));
    const source = await screen.findByRole("textbox", { name: "Markdown source" });
    source.focus();
    await pressFindVault();
    await screen.findByRole("dialog", { name: "Search" });
    expect(findField()).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Search" })).toBeNull();
    expect(source).toHaveFocus();
  });

  it("finds as it is typed, after the typing rests, marking each match", async () => {
    const { previews } = api();
    await openText();
    await userEvent.type(findField(), "old");
    await within(sheet()).findByText("2 matches in 2 notes");
    expect(within(sheet()).getByRole("button", { name: "Line 3: the old plan" })).toBeInTheDocument();
    // One request for the rested query, a find only.
    expect(previews).toEqual([
      {
        path: "/Work",
        find: "old",
        replace: null,
        regex: false,
        ignoreCase: true,
        word: false,
      },
    ]);
    expect([...sheet().querySelectorAll("mark")].map((m) => m.textContent)).toEqual(["old", "old"]);
    // No replacement, nothing to tick.
    expect(within(sheet()).queryByRole("checkbox")).toBeNull();
    expect(within(sheet()).queryByRole("textbox", { name: "Replace with" })).toBeNull();
  });

  it("the Replace row opens from its button, and an empty replacement deletes the matches", async () => {
    const { previews, applied } = api();
    await openText();
    await userEvent.type(findField(), "old");
    await within(sheet()).findByText("2 matches in 2 notes");
    const toggle = within(sheet()).getByRole("button", { name: "Replace" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(replaceField()).toHaveValue("");
    // Open with nothing typed: a replace with nothing, with its plan and checkboxes.
    await within(sheet()).findByRole("checkbox", { name: "/Work/a.md" });
    expect(previews.at(-1)).toMatchObject({ find: "old", replace: "" });
    await userEvent.click(within(sheet()).getByRole("button", { name: "Replace in 2 notes" }));
    await screen.findByText("Replaced 12 in 4 notes");
    expect(applied[0]).toMatchObject({ replace: "", notes: ["/Work/a.md", "/Work/Projects/b.md"] });
    // Closed again, a plain find.
    await userEvent.click(toggle);
    await waitFor(() => expect(previews.at(-1)).toMatchObject({ replace: null }));
    expect(within(sheet()).queryByRole("checkbox")).toBeNull();
  });

  it("Ctrl+Shift+F again, with Text mode open, takes the focus back to Find with its text selected", async () => {
    api();
    await openText();
    await userEvent.type(findField(), "old");
    await userEvent.click(within(sheet()).getByRole("button", { name: "Replace" }));
    expect(replaceField()).toHaveFocus();
    await pressFindVault();
    const field = findField() as HTMLInputElement;
    expect(field).toHaveFocus();
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, 3]);
  });

  it("results group by note with a labelled checkbox each, ticked", async () => {
    api();
    await replacing();
    const notes = within(sheet()).getByRole("list", { name: "Notes" });
    const groups = within(notes)
      .getAllByRole("listitem")
      .filter((li) => li.parentElement === notes);
    expect(groups).toHaveLength(2);
    for (const [group, path] of [
      [groups[0], "/Work/a.md"],
      [groups[1], "/Work/Projects/b.md"],
    ] as const) {
      expect(within(group).getByRole("checkbox", { name: path })).toBeChecked();
    }
  });

  it("with a replacement, lines show <del> and <ins>", async () => {
    api();
    await replacing();
    await waitFor(() => expect([...sheet().querySelectorAll("ins")].map((m) => m.textContent)).toEqual(["new", "new"]));
    expect([...sheet().querySelectorAll("del")].map((m) => m.textContent)).toEqual(["old", "old"]);
    expect(sheet().querySelector("mark")).toBeNull();
    // A button's content is flattened for its name: the name says the line before and after in words.
    expect(within(sheet()).getByRole("button", { name: "Line 3: the old plan, becomes: the new plan" })).toBeInTheDocument();
    expect(within(sheet()).getByRole("button", { name: "Line 1: old, becomes: new" })).toBeInTheDocument();
  });

  it("link warnings show above the list", async () => {
    api();
    await replacing();
    const warning = within(sheet()).getByText("[[old]] in /Work/a.md would no longer link");
    const notes = within(sheet()).getByRole("list", { name: "Notes" });
    expect(warning.compareDocumentPosition(notes) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('the button says "Replace in 2 notes" and sends only the ticked paths', async () => {
    const { previews, applied } = api();
    await replacing();
    const button = within(sheet()).getByRole("button", {
      name: "Replace in 2 notes",
    });
    await userEvent.click(within(sheet()).getByRole("checkbox", { name: "/Work/Projects/b.md" }));
    expect(button).toHaveAccessibleName("Replace in 1 note");
    const before = previews.length;
    await userEvent.click(button);
    expect(await screen.findByText("Replaced 12 in 4 notes")).toBeInTheDocument();
    expect(applied).toEqual([
      {
        path: "/Work",
        find: "old",
        replace: "new",
        regex: false,
        ignoreCase: true,
        word: false,
        plan: `plan-${before}`,
        notes: ["/Work/a.md"],
      },
    ]);
    // The plan is spent: the sheet previews again.
    await waitFor(() => expect(previews.length).toBe(before + 1));
  });

  it("a 409 says which notes changed and previews again", async () => {
    const { previews, applied } = api(() =>
      json(409, {
        error: "/Work/a.md changed since the preview.",
        changed: ["/Work/a.md"],
      }),
    );
    await replacing();
    const before = previews.length;
    await userEvent.click(within(sheet()).getByRole("button", { name: "Replace in 2 notes" }));
    expect(await within(sheet()).findByRole("alert")).toHaveTextContent(
      "Nothing was replaced: /Work/a.md changed since the preview. Here is the preview again.",
    );
    expect(applied).toHaveLength(1);
    await waitFor(() => expect(previews.length).toBe(before + 1));
    expect(
      await within(sheet()).findByRole("button", {
        name: "Replace in 2 notes",
      }),
    ).toBeEnabled();
  });

  it("a replace that changes nothing says so, not \"Replaced 0\"", async () => {
    api(() => json(200, { replaced: 0, notes: 0, versions: [] }));
    await replacing();
    await userEvent.click(within(sheet()).getByRole("button", { name: "Replace in 2 notes" }));
    expect(await screen.findByText("Nothing changed: each match already read as its replacement")).toBeInTheDocument();
    expect(screen.queryByText(/Replaced 0/)).not.toBeInTheDocument();
  });

  it("a plan that ran out or was used says so in the sheet's words", async () => {
    api(() => json(400, { error: "unknown or expired plan 0123abcd (a plan lasts an hour, and not across a server restart); preview again" }));
    await replacing();
    await userEvent.click(within(sheet()).getByRole("button", { name: "Replace in 2 notes" }));
    expect(await within(sheet()).findByRole("alert")).toHaveTextContent(
      /^Nothing was replaced: the preview had run out, or was used already\. Here is the preview again\.$/,
    );
  });

  it("a replacement the same as the text found, case and all, asks no replace and says why", async () => {
    const { previews } = api();
    await openText();
    await userEvent.click(within(sheet()).getByRole("button", { name: "Match case" }));
    await userEvent.type(findField(), "old");
    await userEvent.click(within(sheet()).getByRole("button", { name: "Replace" }));
    await userEvent.type(replaceField(), "old");
    expect(within(sheet()).getByText("The replacement is the text found; nothing would change.")).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 300));
    expect(previews.at(-1)).toMatchObject({ find: "old", replace: null });
    expect(within(sheet()).queryByRole("button", { name: /Replace in/ })).not.toBeInTheDocument();
  });

  it("an invalid pattern says why and asks nothing", async () => {
    const { previews } = api();
    await openText();
    await userEvent.click(within(sheet()).getByRole("button", { name: "Regular expression" }));
    await userEvent.type(findField(), "a(");
    expect(findField()).toHaveAttribute("aria-invalid", "true");
    expect(findField()).toHaveAccessibleDescription(/./);
    await new Promise((r) => setTimeout(r, 300));
    expect(previews).toEqual([]);
  });

  it("offline the Text chip is disabled with the needs-a-connection title", async () => {
    api();
    await openText();
    act(() => useOfflineMode.setState({ offline: true }));
    const text = within(within(sheet()).getByRole("group", { name: "Search mode" })).getByRole("button", { name: "Text" });
    expect(text).toBeDisabled();
    expect(text).toHaveAttribute("title", "Needs a connection");
    // The words search of the copy instead, the mode kept for when the connection is back.
    expect(within(sheet()).getByRole("searchbox", { name: "Search" })).toBeInTheDocument();
    expect(useEditor.getState().searchMode).toBe("text");
  });
});
