// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDiscreet } from "../discreet/state";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";
import { FakeSocket } from "../test/socket";

beforeEach(() => {
  FakeSocket.all = [];
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(min-width: 64rem)", media: query, addEventListener() {}, removeEventListener() {} }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useSession.getState().reset();
  useEditor.getState().reset();
  useDiscreet.getState().reset();
  localStorage.clear();
  sessionStorage.clear();
});

const note = (path: string) => ({ name: path.slice(path.lastIndexOf("/") + 1), path, size: 1, kind: "note", mediaType: "text/markdown" });

const tree = {
  name: "Work",
  path: "/Work",
  folders: [
    {
      name: "Book",
      path: "/Work/Book",
      folders: [{ name: "Appendix", path: "/Work/Book/Appendix", folders: [], notes: [note("/Work/Book/Appendix/Sources.md")] }],
      notes: [note("/Work/Book/01 Opening.md"), note("/Work/Book/02 End.md")],
    },
  ],
  notes: [],
};

function api(texts: Record<string, string>) {
  return fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [{ name: "Work", notes: 3, embeddings: "internal", canWrite: true, level: "owner" }]),
    "POST /api/ws-ticket": () => json(200, { ticket: "t1", expiresAt: "2026-11-17T10:00:30Z" }),
    "GET /api/calendar/whats-on": () => json(200, { items: [], count: 0, overdue: false, vaults: [], couldntRead: 0, couldntReadVaults: [], today: "2026-11-13" }),
    "GET /api/embeddings": () => json(200, []),
    "GET /api/vaults/*": (r) => {
      const what = new URL(r.url).pathname.split("/")[4];
      if (what === "publications") return json(200, { publications: [], unpublishable: [] });
      return json(200, { damaged: 0, root: tree });
    },
    "GET /api/notes/*": (r) => {
      const path = decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length));
      return json(200, { path, content: texts[path] ?? "", version: "v1", lastWriter: "Bob", lastWriteAt: "2026-11-17T10:00:00Z" });
    },
    "GET /api/links/*": () => json(200, []),
    "GET /api/backlinks/*": () => json(200, []),
    "GET /api/changes": () => json(200, []),
    "GET /api/member-notices": () => json(200, []),
  });
}

const manuscript = async () => screen.findByRole("article", { name: /.+/ }, { timeout: 3000 });
const headings = (root: HTMLElement) => within(root).getAllByRole("heading").map((h) => `${h.tagName} ${h.textContent}`);

describe("Manuscript", () => {
  it("compiles the folder in the tree's order, parts first, each note's headings a level down under its name or its own title", async () => {
    api({
      "/Work/Book/01 Opening.md": "---\nstatus: draft\n---\n# The Opening\n\n## Scene\nText one.",
      "/Work/Book/02 End.md": "## Last words\nText two.",
      "/Work/Book/Appendix/Sources.md": "# Sources\nA list.",
    });
    renderApp("/manuscript/Work/Book");
    const root = await manuscript();
    expect(root).toHaveAccessibleName("Book");
    expect(headings(root)).toEqual(["H1 Book", "H2 Appendix", "H3 Sources", "H2 The Opening", "H3 Scene", "H2 02 End", "H3 Last words"]);
    // Properties are left out; the order is said above it.
    expect(root).not.toHaveTextContent("status");
    expect(screen.getByText(/In the tree's order/)).toBeInTheDocument();
  });

  it("follows a compile list in a note of the folder, titled by it, and names what it doesn't find", async () => {
    api({
      "/Work/Book/01 Opening.md": '---\ntitle: My Book\ncompile: ["[[02 End]]", "Appendix/Sources", "Nope"]\n---\nNot a chapter.',
      "/Work/Book/02 End.md": "Text two.",
      "/Work/Book/Appendix/Sources.md": "A list.",
    });
    renderApp("/manuscript/Work/Book");
    const root = await manuscript();
    expect(headings(root)).toEqual(["H1 My Book", "H2 02 End", "H2 Sources"]);
    expect(root).not.toHaveTextContent("Not a chapter.");
    expect(screen.getByRole("status")).toHaveTextContent("Not found in this folder: Nope");
  });

  it("compiles at most 200 chapters of a long compile list, and says the rest is left out (L10-18)", async () => {
    api({
      "/Work/Book/01 Opening.md": `---\ncompile: [${Array(1000).fill('"02 End"').join(", ")}]\n---\nNot a chapter.`,
      "/Work/Book/02 End.md": "Text two.",
      "/Work/Book/Appendix/Sources.md": "A list.",
    });
    renderApp("/manuscript/Work/Book");
    const root = await manuscript();
    expect(root.querySelectorAll("[data-chapter]")).toHaveLength(200);
    expect(screen.getByText("A manuscript compiles at most 200 notes: the rest of the compile: list is left out.")).toBeInTheDocument();
  });

  it("prints the manuscript, titled, from its bar", async () => {
    api({ "/Work/Book/01 Opening.md": "One.", "/Work/Book/02 End.md": "Two.", "/Work/Book/Appendix/Sources.md": "Three." });
    renderApp("/manuscript/Work/Book");
    const root = await manuscript();
    let marked = false;
    vi.spyOn(window, "print").mockImplementation(() => {
      marked = root.hasAttribute("data-print-root");
    });
    await userEvent.click(screen.getByRole("button", { name: "Print or save as PDF…" }));
    await vi.waitFor(() => expect(window.print).toHaveBeenCalled(), { timeout: 3000 });
    expect(marked).toBe(true);
    dispatchEvent(new Event("afterprint"));
  });
});
