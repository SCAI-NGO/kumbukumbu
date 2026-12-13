// SPDX-License-Identifier: AGPL-3.0-or-later
import { menuText } from "../test/menu";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";

const entry = (path: string, kind = "note", mediaType = "text/markdown") => ({ name: path.split("/").at(-1)!, path, size: 10, kind, mediaType, version: `v-${path}` });
const tree = {
  damaged: 0,
  root: {
    name: "Work",
    path: "/Work",
    folders: [],
    notes: [
      entry("/Work/a shot.png", "image", "image/png"),
      entry("/Work/data.xlsx", "file", "application/octet-stream"),
      entry("/Work/plan.md"),
      entry("/Work/report.pdf", "pdf", "application/pdf"),
      entry("/Work/z photo.jpg", "image", "image/jpeg"),
    ],
  },
};

const drawer = () => screen.getByRole("dialog", { name: "File tree" });

async function openDrawer(extra: Parameters<typeof fakeApi>[0] = {}, start = "/notes/Work/plan.md") {
  fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [{ name: "Work", notes: 4, embeddings: "internal" }]),
    "GET /api/embeddings": () => json(200, []),
    "GET /api/vaults/Work/tree": () => json(200, tree),
    "GET /api/notes/*": (r) => json(200, { path: decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length)), content: "Text.", version: "v1", lastWriter: "ada", lastWriteAt: "2026-10-25T09:00:00Z" }),
    "GET /api/links/*": () => json(200, []),
    "GET /api/backlinks/*": () => json(200, []),
    "GET /api/changes": () => json(200, []),
    // The lightbox, once open: the file is gone meanwhile.
    "GET /api/files/*": () => json(404, { error: "No such file" }),
    "GET /api/version/*": () => json(404, { error: "No such file" }),
    ...extra,
  });
  const router = renderApp(start);
  await userEvent.click(await screen.findByRole("button", { name: "Open file tree" }));
  await within(drawer()).findByText("report.pdf");
  return router;
}

beforeEach(() => {
  window.innerWidth = 390;
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useSession.getState().reset();
  useEditor.getState().reset();
});

describe("attachments in the tree", () => {
  it("shows each entry with its kind's icon and an attachment's name with its extension", async () => {
    await openDrawer();
    const kinds = [...drawer().querySelectorAll("[data-file-kind]")].map((e) => `${e.getAttribute("data-file-kind")} ${e.textContent}`);
    expect(kinds).toEqual(["image a shot.png", "file data.xlsx", "note plan", "pdf report.pdf", "image z photo.jpg"]);
    expect(within(drawer()).getByRole("button", { name: "Actions for report.pdf" })).toBeInTheDocument();
    expect(within(drawer()).getByRole("button", { name: "Actions for plan" })).toBeInTheDocument();
  });

  it("leaves out the folders of a source's pictures, in the tree", async () => {
    const withPictures = {
      ...tree,
      root: {
        ...tree.root,
        folders: [{ name: ".wikipedia", path: "/Work/.wikipedia", notes: [], folders: [{ name: "Plan", path: "/Work/.wikipedia/Plan", notes: [entry("/Work/.wikipedia/Plan/Portrait.jpg", "image", "image/jpeg")], folders: [] }] }],
      },
    };
    await openDrawer({ "GET /api/vaults/Work/tree": () => json(200, withPictures) });
    expect(within(drawer()).queryByRole("button", { name: /wikipedia/ })).not.toBeInTheDocument();
    expect(within(drawer()).queryByText("Portrait.jpg")).not.toBeInTheDocument();
  });

  it("opens an attachment in the lightbox with the folder's attachments in order", async () => {
    const router = await openDrawer();
    await userEvent.click(within(drawer()).getByRole("button", { name: "report.pdf" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/view/Work/report.pdf"));
    expect(router.state.location.state).toEqual({ paths: ["/Work/a shot.png", "/Work/data.xlsx", "/Work/report.pdf", "/Work/z photo.jpg"] });
  });

  it("opens a file in the lightbox, not as a note", async () => {
    const router = await openDrawer();
    await userEvent.click(within(drawer()).getByRole("button", { name: "data.xlsx" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/view/Work/data.xlsx"));
  });

  it("the vault's menu opens its gallery, after Upload…", async () => {
    const router = await openDrawer();
    await userEvent.click(within(drawer()).getByRole("button", { name: "Actions for Work" }));
    const items = screen.getAllByRole("menuitem").map(menuText);
    expect(items.indexOf("Gallery")).toBe(items.indexOf("Upload…") + 1);
    await userEvent.click(screen.getByRole("menuitem", { name: "Gallery" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/gallery/Work"));
  });

  it("the tree's toolbar has Calendar for every vault, and the vault's menu doesn't repeat it", async () => {
    const router = await openDrawer();
    await userEvent.click(within(drawer()).getByRole("button", { name: "Actions for Work" }));
    expect(screen.queryByRole("menuitem", { name: "Calendar" })).not.toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    // Every vault has a calendar: no folder to look for first.
    await userEvent.click(within(drawer()).getByRole("button", { name: "Calendar & tasks" }));
    await userEvent.click(within(drawer()).getByRole("button", { name: "Calendar" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/calendar/Work"));
  });

  it("renames or moves an attachment from its menu in the tree, keeping its extension", async () => {
    await openDrawer();
    await userEvent.click(within(drawer()).getByRole("button", { name: "Actions for report.pdf" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Rename or move…" }));
    const dialog = await screen.findByRole("dialog", { name: /report\.pdf/ });
    expect(within(dialog).getByRole("textbox")).toHaveValue("report");
  });

  it("moves an attachment to the trash from its menu in the tree, at the version the tree shows, with Undo", async () => {
    const deleted: string[] = [];
    await openDrawer({
      "DELETE /api/files/*": (r) => {
        const url = new URL(r.url);
        deleted.push(`${decodeURIComponent(url.pathname)}?${decodeURIComponent(url.search.slice(1))}`);
        return new Response(null, { status: 204 });
      },
    });
    await userEvent.click(within(drawer()).getByRole("button", { name: "Actions for report.pdf" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Move to trash" }));
    await waitFor(() => expect(deleted).toEqual(["/api/files/Work/report.pdf?version=v-/Work/report.pdf"]));
    expect(screen.queryByRole("dialog", { name: /report\.pdf/ })).toBeNull();
    expect(await screen.findByText("“report.pdf” moved to trash")).toBeInTheDocument();
  });

  it("offers an attachment Copy file path only, and says inside the drawer it was copied", async () => {
    await openDrawer();
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    await userEvent.click(within(drawer()).getByRole("button", { name: "Actions for report.pdf" }));
    const items = screen.getAllByRole("menuitem").map(menuText);
    expect(items.slice(0, 2)).toEqual(["Copy", "Copy file path"]);
    expect(items).not.toContain("Copy wiki link");
    expect(items).not.toContain("Copy markdown link");
    await userEvent.click(screen.getByRole("menuitem", { name: "Copy file path" }));
    expect(writeText).toHaveBeenCalledWith("/Work/report.pdf");
    expect(await within(drawer()).findByText("Copied")).toBeInTheDocument();
  });

  it("says inside the drawer when a copy fails", async () => {
    await openDrawer();
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: vi.fn().mockRejectedValue(new Error("denied")) } });
    await userEvent.click(within(drawer()).getByRole("button", { name: "Actions for plan" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Copy wiki link" }));
    expect(await within(drawer()).findByText("Couldn't copy. Copy it by hand.")).toBeInTheDocument();
  });

  it("gives a note of a read-only vault a menu with the three copy items and nothing that writes", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    await openDrawer({
      "GET /api/vaults": () =>
        json(200, [{ name: "Work", notes: 4, embeddings: "internal", pending: false, canWrite: false, level: "read", shared: true, owner: '"Alice"', membership: "m1" }]),
    });
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    await userEvent.click(within(drawer()).getByRole("button", { name: "Actions for plan" }));
    expect(screen.getAllByRole("menuitem").map(menuText)).toEqual(["Open graph…", "Copy", "Copy wiki link", "Copy markdown link", "Copy file path"]);
    await userEvent.click(screen.getByRole("menuitem", { name: "Copy markdown link" }));
    expect(writeText).toHaveBeenCalledWith("[plan](/plan.md)");
  });

  it("moves a note to the trash from its menu in the tree and stays on the open note when that is another", async () => {
    const deleted: string[] = [];
    const router = await openDrawer(
      {
        "DELETE /api/notes/*": (r) => {
          deleted.push(decodeURIComponent(new URL(r.url).pathname));
          return new Response(null, { status: 204 });
        },
      },
      "/notes/Work/elsewhere.md",
    );
    await userEvent.click(within(drawer()).getByRole("button", { name: "Actions for plan" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Move to trash" }));
    await waitFor(() => expect(deleted).toEqual(["/api/notes/Work/plan.md"]));
    expect(await screen.findByText("“plan” moved to trash")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/notes/Work/elsewhere.md");
  });

  it("takes F2 and Del on a file's row: Rename or move… and Move to trash", async () => {
    const deleted: string[] = [];
    await openDrawer(
      {
        "DELETE /api/notes/*": (r) => {
          deleted.push(decodeURIComponent(new URL(r.url).pathname));
          return new Response(null, { status: 204 });
        },
      },
      "/notes/Work/elsewhere.md",
    );
    const plan = within(drawer()).getByRole("button", { name: /^plan/ });
    plan.focus();
    await userEvent.keyboard("{F2}");
    expect(await screen.findByRole("dialog", { name: "Rename or move plan" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    within(drawer()).getByRole("button", { name: /^plan/ }).focus();
    await userEvent.keyboard("{Delete}");
    await waitFor(() => expect(deleted).toEqual(["/api/notes/Work/plan.md"]));
  });
});
