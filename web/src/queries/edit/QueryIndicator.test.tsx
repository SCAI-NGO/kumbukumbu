// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../../state/editor";
import { useSession } from "../../state/session";
import { fakeApi, json, renderApp, user } from "../../test/app";
import { embedsIn } from "./QueryIndicator";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useSession.getState().reset();
  useEditor.getState().reset();
});

const DUE = "/Work/Queries/Due.md";
const CONTENT = "---\ntype: query\nparams:\n  month:\n    type: number\nstatus: draft\n---\nDue soon.\n\n```base\nviews:\n  - type: table\n    name: Due\n```\n";
const backlink = (path: string, text: string) => ({ path, line: 1, text, ambiguous: false });

function serve(content = CONTENT) {
  const tree = { damaged: 0, root: { name: "Work", path: "/Work", folders: [], notes: [{ name: "inbox.md", path: "/Work/inbox.md", size: 10 }] } };
  fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [{ name: "Work", notes: 2, embeddings: "internal" }]),
    "GET /api/embeddings": () => json(200, []),
    "GET /api/vaults/Work/tree": () => json(200, tree),
    "GET /api/notes/*": () => json(200, { path: DUE, content, version: "v1", lastWriter: "ada", lastWriteAt: "2026-10-25T09:00:00Z" }),
    "GET /api/links/*": () => json(200, []),
    "GET /api/backlinks/*": () => json(200, [backlink("/Work/inbox.md", "![[Due]]"), backlink("/Work/inbox.md", "and ![[Due#Soon]]"), backlink("/Work/readme.md", "See [[Due]].")]),
    "GET /api/changes": () => json(200, []),
    "GET /api/member-notices": () => json(200, []),
  });
}

describe("the query indicator (G1)", () => {
  it("counts the notes that embed the query, not those that only link to it (Q5)", () => {
    expect(embedsIn(DUE, [backlink("/Work/a.md", "![[Due]] and ![[Other]]"), backlink("/Work/a.md", "![[Queries/Due.md|due]]"), backlink("/Work/b.md", "[[Due]]"), backlink("/Work/c.md", "![[Overdue]]")])).toBe(1);
  });

  it("stands in the note's bar for type and params, which the properties box leaves out in Read mode", async () => {
    serve();
    const u = userEvent.setup();
    renderApp(`/notes${DUE}`);
    const chip = await within(await screen.findByRole("group", { name: "This note" })).findByRole("button", { name: "Query" });
    const properties = screen.getByLabelText("Properties");
    expect(properties).toHaveTextContent("status");
    expect(properties).not.toHaveTextContent("type");
    expect(properties).not.toHaveTextContent("params");
    await u.click(chip);
    const region = screen.getByRole("region", { name: "Query parameters" });
    expect(region).toHaveTextContent("month");
    expect(region).toHaveTextContent("Used in 1 note");
    await u.click(within(region).getByRole("button", { name: "Edit query…" }));
    expect(await screen.findByRole("dialog", { name: "Edit query" })).toBeInTheDocument();
  });

  it("Edit in Write starts Write mode", async () => {
    serve();
    const u = userEvent.setup();
    renderApp(`/notes${DUE}`);
    await u.click(await screen.findByRole("button", { name: "Query" }));
    await u.click(screen.getByRole("button", { name: "Edit in Write" }));
    expect(useEditor.getState().mode).toBe("write");
  });

  it("is not there for a note that isn't a query", async () => {
    serve("---\nstatus: draft\n---\nText.\n");
    renderApp(`/notes${DUE}`);
    expect(await screen.findByLabelText("Properties")).toHaveTextContent("status");
    expect(screen.queryByRole("button", { name: "Query" })).not.toBeInTheDocument();
  });
});
