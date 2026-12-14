// SPDX-License-Identifier: AGPL-3.0-or-later
// A Zotero item in the tree (Zotero items design §3.3, §7.2): its Z, and its PDF a child of its note, never a file of a
// folder of its own.
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";

const ITEM = "/Papers/Attention Is All You Need.md";
const PDF = "/Papers/.zotero/Attention Is All You Need/Attention Is All You Need.pdf";
const entry = (path: string, extra: Record<string, unknown> = {}) => ({ name: path.split("/").at(-1)!, path, size: 10, kind: "note", mediaType: "text/markdown", ...extra });

beforeEach(() => {
  window.innerWidth = 390;
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useSession.getState().reset();
  useEditor.getState().reset();
});

async function openTree() {
  fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [{ name: "Papers", notes: 2, canWrite: true, level: "owner" }]),
    "GET /api/embeddings": () => json(200, []),
    "GET /api/vaults/Papers/tree": () =>
      json(200, {
        damaged: 0,
        root: {
          name: "Papers",
          path: "/Papers",
          folders: [
            {
              name: ".zotero",
              path: "/Papers/.zotero",
              notes: [],
              folders: [{ name: "Attention Is All You Need", path: "/Papers/.zotero/Attention Is All You Need", folders: [], notes: [entry(PDF, { kind: "pdf", mediaType: "application/pdf", version: "p1" })] }],
            },
          ],
          notes: [entry(ITEM, { source: true, external: "zotero" }), entry("/Papers/Mine.md"), entry("/Papers/Schiller.md", { source: true, external: "wikipedia" })],
        },
      }),
    "GET /api/notes/*": () => json(200, { path: "/Papers/Mine.md", content: "# Mine\n", version: "v1", lastWriter: "ada", lastWriteAt: "2026-12-03T10:12:00Z", current: true, source: false }),
    "GET /api/links/*": () => json(200, []),
    "GET /api/backlinks/*": () => json(200, []),
    "GET /api/changes": () => json(200, []),
    "GET /api/vaults/Papers/calendar/entry": () => json(200, { entry: null, couldntRead: null, canWrite: true }),
  });
  const router = renderApp("/notes/Papers/Mine.md");
  await userEvent.click(await screen.findByRole("button", { name: "Open file tree" }));
  return { drawer: await screen.findByRole("dialog", { name: "File tree" }), router };
}

it("marks a Zotero item with its Z in the sources' colour, and an article with its W", async () => {
  const { drawer } = await openTree();
  const item = await within(drawer).findByRole("button", { name: /^Attention Is All You Need\s*Zotero item$/ });
  expect(item).toHaveClass("text-kind-source");
  expect(within(item).getByRole("img", { name: "Zotero item" })).toHaveTextContent("Z");
  const article = within(drawer).getByRole("button", { name: /^Schiller\s*Wikipedia article$/ });
  expect(within(article).getByRole("img", { name: "Wikipedia article" })).toHaveTextContent("W");
});

it("shows the PDF under its note, folds it away and back, and never the Zotero folder", async () => {
  const { drawer, router } = await openTree();
  const disclosure = await within(drawer).findByRole("button", { name: "PDF of Attention Is All You Need" });
  expect(disclosure).toHaveAttribute("aria-expanded", "true");
  const pdf = within(drawer).getByRole("button", { name: /^Attention Is All You Need\.pdf/ });
  // One level below its note.
  expect(Number.parseInt((pdf.closest("li") as HTMLElement).style.paddingLeft || "0")).toBeGreaterThan(Number.parseInt((disclosure.closest("li") as HTMLElement).style.paddingLeft || "0"));
  expect(within(drawer).queryByRole("button", { name: /\.zotero/ })).toBeNull();
  // It goes where its note goes: no menu of its own to rename, move or trash it.
  expect(within(drawer).queryByRole("button", { name: "Actions for Attention Is All You Need.pdf" })).toBeNull();

  await userEvent.click(disclosure);
  expect(disclosure).toHaveAttribute("aria-expanded", "false");
  expect(within(drawer).queryByRole("button", { name: /^Attention Is All You Need\.pdf/ })).toBeNull();
  await userEvent.click(disclosure);
  await userEvent.click(within(drawer).getByRole("button", { name: /^Attention Is All You Need\.pdf/ }));
  await waitFor(() => expect(decodeURIComponent(router.state.location.pathname)).toBe(`/view${PDF}`));
});
