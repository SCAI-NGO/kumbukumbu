// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";

const entry = (path: string, source: boolean) => ({ name: path.split("/").at(-1)!, path, size: 10, kind: "note", mediaType: "text/markdown", source });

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

describe("articles in the tree (mount vaults design §7.5)", () => {
  it("marks an article in the sources' colour with a W, and her own note beside it as any other", async () => {
    fakeApi({
      "GET /api/session": () => json(200, { user, previousSignInAt: null }),
      "GET /api/vaults": () => json(200, [{ name: "Wiki", notes: 2, canWrite: true, level: "owner", kind: "wikipedia" }]),
      "GET /api/embeddings": () => json(200, []),
      "GET /api/vaults/Wiki/tree": () => json(200, { damaged: 0, root: { name: "Wiki", path: "/Wiki", folders: [], notes: [entry("/Wiki/Mine.md", false), entry("/Wiki/Weimar.md", true)] } }),
      "GET /api/notes/*": () => json(200, { path: "/Wiki/Mine.md", content: "# Mine\n", version: "v1", lastWriter: "ada", lastWriteAt: "2026-12-03T10:12:00Z", current: true, source: false }),
      "GET /api/links/*": () => json(200, []),
      "GET /api/backlinks/*": () => json(200, []),
      "GET /api/changes": () => json(200, []),
      "GET /api/vaults/Wiki/calendar/entry": () => json(200, { entry: null, couldntRead: null, canWrite: true }),
    });
    renderApp("/notes/Wiki/Mine.md");
    await userEvent.click(await screen.findByRole("button", { name: "Open file tree" }));
    const drawer = await screen.findByRole("dialog", { name: "File tree" });

    // Colour alone fails those who don't see it (WCAG 1.4.1): the W and the words say it too.
    const article = await within(drawer).findByRole("button", { name: /^Weimar\s*Wikipedia article$/ });
    expect(article).toHaveClass("text-kind-source");
    expect(article.querySelector("[data-vault-kind=wikipedia]")).toHaveTextContent("W");

    const mine = within(drawer).getByRole("button", { name: /^Mine/ });
    expect(mine).not.toHaveClass("text-kind-source");
    expect(mine.querySelector("[data-vault-kind]")).toBeNull();
    expect(mine).not.toHaveTextContent("Wikipedia article");
  });
});
