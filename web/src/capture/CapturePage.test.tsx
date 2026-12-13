// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";
import { CAPTURE_CACHE } from "./shares";

const origin = window.location.origin;

/** Cache Storage with the capture cache holding `entries` (path → response). */
function stubCaches(entries: Record<string, Response>) {
  const map = new Map(Object.entries(entries).map(([path, r]) => [new URL(path, origin).href, r]));
  const href = (key: string | Request) => new URL(typeof key === "string" ? key : key.url, origin).href;
  const cache = {
    put: async (key: string | Request, r: Response) => void map.set(href(key), r),
    match: async (key: string | Request) => map.get(href(key))?.clone(),
    delete: async (key: string | Request) => map.delete(href(key)),
    keys: async () => [...map.keys()].map((url) => new Request(url)),
  };
  const opened: string[] = [];
  vi.stubGlobal("caches", { open: async (name: string) => (opened.push(name), cache) });
  return { map, opened };
}

const share = (id: string, fields: Partial<{ title: string; text: string; url: string; files: { name: string; type: string; size: number }[] }>) =>
  new Response(JSON.stringify({ id, at: "2026-12-08T08:14:00.000Z", title: "", text: "", url: "", files: [], ...fields }));

const vaults = [
  { name: "Work", notes: 3, embeddings: "internal", level: "owner", canWrite: true },
  { name: "Shared", notes: 3, embeddings: "internal", level: "read", canWrite: false, shared: true, owner: "Bob" },
];

const workTree = {
  damaged: 0,
  root: {
    name: "Work",
    path: "/Work",
    notes: [
      { name: "Reading list.md", path: "/Work/Reading list.md", kind: "note" },
      { name: "Locked.md", path: "/Work/Locked.md", kind: "note", readOnlyMine: true },
    ],
    folders: [
      { name: "Inbox", path: "/Work/Inbox", folders: [], notes: [{ name: "IMG_1.jpg", path: "/Work/Inbox/IMG_1.jpg", kind: "image" }] },
      {
        name: "Projects",
        path: "/Work/Projects",
        folders: [],
        notes: [
          { name: "Pump.md", path: "/Work/Projects/Pump.md", kind: "note" },
          { name: "Diagram.png", path: "/Work/Projects/Diagram.png", kind: "image" },
        ],
      },
    ],
  },
};

const homeTree = { damaged: 0, root: { name: "Home", path: "/Home", folders: [], notes: [{ name: "Shopping.md", path: "/Home/Shopping.md", kind: "note" }] } };

/**
 * The server: `inbox` is Work's Inbox.md (null: none yet), `notes` the other notes there are (path → content). Work's
 * tree is `work.tree`, answered once `work.gate` (if any) resolves; a test changes it to show the vault changed meanwhile.
 */
function api(inbox: string | null, list: unknown[] = vaults, notes: Record<string, string> = {}, work: { tree: unknown; gate?: Promise<unknown> } = { tree: workTree }) {
  const writes: { path: string; body: unknown }[] = [];
  const content: Record<string, string> = { ...notes, ...(inbox === null ? {} : { "/Work/Inbox.md": inbox }) };
  const pathOf = (r: Request) => decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length));
  const fetch = fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, list),
    "GET /api/embeddings": () => json(200, []),
    "GET /api/account/calendar": () => json(200, { zone: "Europe/Vienna", serverZone: "UTC" }),
    "GET /api/vaults/Work/tree": async () => (await work.gate, json(200, work.tree)),
    "GET /api/vaults/Home/tree": () => json(200, homeTree),
    "GET /api/notes/*": (r) => {
      // Names compare ignoring case, as in a vault.
      const path = Object.keys(content).find((p) => p.toLowerCase() === pathOf(r).toLowerCase()) ?? pathOf(r);
      return path in content ? json(200, { path, content: content[path], version: "v7", lastWriter: "ada", lastWriteAt: "2026-12-07T09:00:00Z" }) : json(404, { error: "No such note" });
    },
    "PUT /api/notes/*": async (r) => {
      const path = pathOf(r);
      const body = (await r.json()) as { content: string };
      writes.push({ path, body });
      content[path] = body.content;
      return json(200, { path, content: "", version: "v8", lastWriter: "ada", lastWriteAt: "2026-12-08T08:14:00Z" });
    },
    "PUT /api/files/*": async (r) => {
      const path = decodeURIComponent(new URL(r.url).pathname.slice("/api/files".length));
      writes.push({ path, body: new TextDecoder().decode(await r.arrayBuffer()) });
      return json(201, { path, mediaType: "image/jpeg", size: 3, version: "f1", lastWriter: "ada", lastWriteAt: "2026-12-08T08:14:00Z" });
    },
    "GET /api/links/*": () => json(200, []),
    "GET /api/backlinks/*": () => json(200, []),
    "GET /api/changes": () => json(200, []),
  });
  return { fetch, writes, work };
}

const recent = (targets: Record<string, string[]>) => localStorage.setItem("kumbu.capture.targets", JSON.stringify(targets));
const stored = () => JSON.parse(localStorage.getItem("kumbu.capture.targets") ?? "{}") as Record<string, string[]>;
/** The note rows: each one's label, and whether it is selected. */
const radios = () => screen.getAllByRole("radio").map((r) => [(r as HTMLInputElement).labels?.[0]?.textContent, (r as HTMLInputElement).checked]);

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-08T08:14:00Z"));
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  vi.unstubAllGlobals();
  useSession.getState().reset();
  useEditor.getState().reset();
});

describe("/capture, what another app shared", () => {
  it("asks once which vault shared items go to, offering only the ones she may write, then saves text and files into its inbox", async () => {
    const { map, opened } = stubCaches({
      "/capture/a1": share("a1", { title: "Stirling engines", url: "https://example.com/s", files: [{ name: "IMG_1.jpg", type: "image/jpeg", size: 3 }] }),
      "/capture/a1/0": new Response("jpg", { headers: { "Content-Type": "image/jpeg" } }),
    });
    const { writes } = api("# Inbox\n\n- older\n");
    renderApp("/capture");

    expect(await screen.findByText("Stirling engines")).toBeInTheDocument();
    expect(screen.getByText("IMG_1.jpg · 3 B")).toBeInTheDocument();
    const select = screen.getByLabelText("Shared items go to");
    expect([...(select as HTMLSelectElement).options].map((o) => o.textContent)).toEqual(["Work"]);
    await userEvent.click(screen.getByRole("button", { name: "Save to Work › Inbox" }));

    expect(await screen.findByText("Saved to Work › Inbox.md")).toBeInTheDocument();
    expect(writes).toEqual([
      // IMG_1.jpg is there already.
      { path: "/Work/Inbox/IMG_1 2.jpg", body: "jpg" },
      { path: "/Work/Inbox.md", body: { content: "# Inbox\n\n- older\n- 2026-12-08 09:14 [Stirling engines](https://example.com/s)\n  ![[Inbox/IMG_1 2.jpg]]\n", version: "v7" } },
    ]);
    expect(opened.every((name) => name === CAPTURE_CACHE)).toBe(true);
    expect(map.size).toBe(0);
    expect(localStorage.getItem("kumbu.capture.vault")).toBe('"Work"');
  });

  it("saves nothing until Save is pressed, even into the vault chosen before, which it preselects (ADR 0162)", async () => {
    localStorage.setItem("kumbu.capture.vault", '"Work"');
    const { map } = stubCaches({ "/capture/b": share("b", { text: "Call the plumber" }) });
    const { writes } = api(null, [{ name: "Home", notes: 1, embeddings: "internal", level: "owner", canWrite: true }, ...vaults]);
    renderApp("/capture");

    expect(await screen.findByText("Call the plumber")).toBeInTheDocument();
    const save = await screen.findByRole("button", { name: "Save to Work › Inbox" });
    expect(save).toBeEnabled();
    expect((screen.getByLabelText("Shared items go to") as HTMLSelectElement).value).toBe("Work");
    expect(writes).toEqual([]);
    expect(map.size).toBe(1);

    await userEvent.click(save);
    expect(await screen.findByText("Saved to Work › Inbox.md")).toBeInTheDocument();
    expect(writes).toEqual([{ path: "/Work/Inbox.md", body: { content: "# Inbox\n\n- 2026-12-08 09:14 Call the plumber\n" } }]);
  });

  it("says so when a share wasn't kept because too much was waiting (ADR 0162)", async () => {
    stubCaches({ "/capture/b": share("b", { text: "Call the plumber" }) });
    api(null);
    renderApp("/capture?full");
    expect(await screen.findByText("Call the plumber")).toBeInTheDocument();
    expect(screen.getByText(/That share wasn't kept: at most 20 shares and 100 MB in all can wait on this device/)).toBeInTheDocument();
  });

  it("drops that notice once she discards what waits", async () => {
    stubCaches({ "/capture/b": share("b", { text: "Call the plumber" }) });
    api(null);
    renderApp("/capture?full");
    await userEvent.click(await screen.findByRole("button", { name: "Discard" }));
    expect(await screen.findByText(/Nothing is waiting to be saved/)).toBeInTheDocument();
    expect(screen.queryByText(/That share wasn't kept/)).not.toBeInTheDocument();
  });

  it("says so when nothing is waiting", async () => {
    stubCaches({});
    api(null);
    renderApp("/capture");
    expect(await screen.findByText(/Nothing is waiting to be saved/)).toBeInTheDocument();
  });
});

describe("/capture, the note a share goes to (ADR 0169)", () => {
  const plumber = () => stubCaches({ "/capture/b": share("b", { text: "Call the plumber" }) });

  it("preselects the note used last and saves the entry at its end, against the version read", async () => {
    recent({ Work: ["Projects/Pump.md"] });
    plumber();
    const { writes } = api(null, vaults, { "/Work/Projects/Pump.md": "# Pump\n\n- valve" });
    renderApp("/capture");

    const save = await screen.findByRole("button", { name: "Save to Work › Pump" });
    expect(radios()).toEqual([
      ["Inbox", false],
      ["Projects / Pump", true],
    ]);
    expect(writes).toEqual([]);
    await userEvent.click(save);
    expect(await screen.findByText("Saved to Work › Projects/Pump.md")).toBeInTheDocument();
    expect(writes).toEqual([{ path: "/Work/Projects/Pump.md", body: { content: "# Pump\n\n- valve\n- 2026-12-08 09:14 Call the plumber\n", version: "v7" } }]);
  });

  it("lets her browse to another note, showing folders and notes she may write but no files, and remembers it", async () => {
    plumber();
    const { writes } = api(null, vaults, { "/Work/Projects/Pump.md": "# Pump\n" });
    renderApp("/capture");

    await userEvent.click(await screen.findByRole("button", { name: "Choose another note…" }));
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reading list" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Locked" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Projects" }));
    expect(screen.queryByText(/Diagram/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Pump" }));

    expect(radios()).toEqual([
      ["Inbox", false],
      ["Projects / Pump", true],
    ]);
    await userEvent.click(screen.getByRole("button", { name: "Save to Work › Pump" }));
    expect(await screen.findByText("Saved to Work › Projects/Pump.md")).toBeInTheDocument();
    expect(writes).toEqual([{ path: "/Work/Projects/Pump.md", body: { content: "# Pump\n- 2026-12-08 09:14 Call the plumber\n", version: "v7" } }]);
    expect(stored()).toEqual({ Work: ["Projects/Pump.md"] });
  });

  it("leaves a source's folders out of the folders to browse and to make a note in", async () => {
    plumber();
    const withSource = {
      ...workTree,
      root: {
        ...workTree.root,
        folders: [...workTree.root.folders, { name: ".wikipedia", path: "/Work/.wikipedia", folders: [], notes: [{ name: "Portrait.jpg", path: "/Work/.wikipedia/Ada/Portrait.jpg", kind: "image" }] }],
      },
    };
    api(null, vaults, {}, { tree: withSource });
    renderApp("/capture");
    await userEvent.click(await screen.findByRole("button", { name: "Choose another note…" }));
    expect(screen.queryByRole("button", { name: ".wikipedia" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    await userEvent.click(await screen.findByRole("button", { name: "New note…" }));
    const folder = screen.getByLabelText("Folder") as HTMLSelectElement;
    expect([...folder.options].map((o) => o.textContent)).toEqual(["Work (top level)", "Work / Inbox", "Work / Projects"]);
  });

  it("returns from the browser without a pick on Back", async () => {
    plumber();
    api(null);
    renderApp("/capture");
    await userEvent.click(await screen.findByRole("button", { name: "Choose another note…" }));
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(radios()).toEqual([["Inbox", true]]);
  });

  it("leaves out remembered notes that are read-only or gone, and selects the Inbox", async () => {
    recent({ Work: ["Locked.md", "Gone.md"] });
    plumber();
    api(null);
    renderApp("/capture");
    expect(await screen.findByRole("button", { name: "Choose another note…" })).toBeInTheDocument();
    expect(radios()).toEqual([["Inbox", true]]);
    expect(screen.getByRole("button", { name: "Save to Work › Inbox" })).toBeEnabled();
  });

  it("makes a new note in the folder she picks, with its heading, written only to create, and remembers it first", async () => {
    recent({ Work: ["Reading list.md"] });
    plumber();
    const { writes } = api(null);
    renderApp("/capture");

    await userEvent.click(await screen.findByRole("button", { name: "New note…" }));
    await userEvent.type(screen.getByLabelText("Name"), "Ideas");
    const folder = screen.getByLabelText("Folder") as HTMLSelectElement;
    expect([...folder.options].map((o) => o.textContent)).toEqual(["Work (top level)", "Work / Inbox", "Work / Projects"]);
    await userEvent.selectOptions(folder, "/Work/Projects");
    await userEvent.click(screen.getByRole("button", { name: "Use this name" }));

    expect(radios()).toEqual([
      ["Inbox", false],
      ["Reading list", false],
      ["Projects / Ideas", true],
    ]);
    await userEvent.click(screen.getByRole("button", { name: "Save to Work › Ideas" }));
    expect(await screen.findByText("Saved to Work › Projects/Ideas.md")).toBeInTheDocument();
    expect(writes).toEqual([{ path: "/Work/Projects/Ideas.md", body: { content: "# Ideas\n\n- 2026-12-08 09:14 Call the plumber\n" } }]);
    expect(stored()).toEqual({ Work: ["Projects/Ideas.md", "Reading list.md"] });
  });

  it.each([
    ["pump", "There's a note named pump.md already."],
    ["a/b", /^That name can't be used/],
    ["  ", /^That name can't be used/],
  ])("refuses the new note name %j", async (name, problem) => {
    plumber();
    api(null);
    renderApp("/capture");
    await userEvent.click(await screen.findByRole("button", { name: "New note…" }));
    await userEvent.type(screen.getByLabelText("Name"), name);
    await userEvent.selectOptions(screen.getByLabelText("Folder"), "/Work/Projects");
    await userEvent.click(screen.getByRole("button", { name: "Use this name" }));
    expect(screen.getByText(problem)).toBeInTheDocument();
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
  });

  it("selects the chosen vault's own last note, else its Inbox, when she changes the vault", async () => {
    recent({ Work: ["Projects/Pump.md"], Home: ["Shopping.md"] });
    plumber();
    api(null, [{ name: "Home", notes: 1, embeddings: "internal", level: "owner", canWrite: true }, ...vaults]);
    localStorage.setItem("kumbu.capture.vault", '"Work"');
    renderApp("/capture");

    expect(await screen.findByRole("button", { name: "Save to Work › Pump" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: "Inbox" }));
    await userEvent.selectOptions(screen.getByLabelText("Shared items go to"), "Home");
    expect(await screen.findByRole("button", { name: "Save to Home › Shopping" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Shopping" })).toBeChecked();
    await userEvent.selectOptions(screen.getByLabelText("Shared items go to"), "Work");
    expect(await screen.findByRole("button", { name: "Save to Work › Pump" })).toBeInTheDocument();
    localStorage.setItem("kumbu.capture.targets", JSON.stringify({ Work: ["Projects/Pump.md"] }));
    await userEvent.selectOptions(screen.getByLabelText("Shared items go to"), "Home");
    expect(await screen.findByRole("button", { name: "Save to Home › Inbox" })).toBeInTheDocument();
  });

  it("writes nothing when the note picked is gone by the time she saves, and says so", async () => {
    recent({ Work: ["Projects/Pump.md"] });
    const { map } = plumber();
    const { writes } = api(null);
    renderApp("/capture");

    await userEvent.click(await screen.findByRole("button", { name: "Save to Work › Pump" }));
    expect(await screen.findByText("No such note")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(writes).toEqual([]);
    expect(map.size).toBe(1);
  });
  it("uploads nothing when the note picked is gone from the vault by the time she saves, and drops it from the rows", async () => {
    recent({ Work: ["Projects/Pump.md"] });
    const { map } = stubCaches({
      "/capture/b": share("b", { text: "Call the plumber", files: [{ name: "IMG_2.jpg", type: "image/jpeg", size: 3 }] }),
      "/capture/b/0": new Response("jpg", { headers: { "Content-Type": "image/jpeg" } }),
    });
    const { writes, work } = api(null, vaults, { "/Work/Projects/Pump.md": "# Pump\n" });
    renderApp("/capture");

    const save = await screen.findByRole("button", { name: "Save to Work › Pump" });
    const projects = workTree.root.folders[1];
    work.tree = { ...workTree, root: { ...workTree.root, folders: [workTree.root.folders[0], { ...projects, notes: projects.notes.filter((n) => n.name !== "Pump.md") }] } };
    await userEvent.click(save);

    expect(await screen.findByText("That note isn't there any more.")).toBeInTheDocument();
    expect(writes).toEqual([]);
    expect(map.size).toBe(2);
    await vi.waitFor(() => expect(radios()).toEqual([["Inbox", true]]));
  });

  it("uploads nothing when a note of the new note's name appeared meanwhile", async () => {
    stubCaches({
      "/capture/b": share("b", { text: "Call the plumber", files: [{ name: "IMG_2.jpg", type: "image/jpeg", size: 3 }] }),
      "/capture/b/0": new Response("jpg", { headers: { "Content-Type": "image/jpeg" } }),
    });
    const { writes, work } = api(null);
    renderApp("/capture");

    await userEvent.click(await screen.findByRole("button", { name: "New note…" }));
    await userEvent.type(screen.getByLabelText("Name"), "Ideas");
    await userEvent.click(screen.getByRole("button", { name: "Use this name" }));
    work.tree = { ...workTree, root: { ...workTree.root, notes: [...workTree.root.notes, { name: "ideas.md", path: "/Work/ideas.md", kind: "note" }] } };
    await userEvent.click(screen.getByRole("button", { name: "Save to Work › Ideas" }));

    expect(await screen.findByText("There's a note named Ideas.md already.")).toBeInTheDocument();
    expect(writes).toEqual([]);
  });

  it("adds every further share to the new note the first one made, under the path the server answered", async () => {
    stubCaches({ "/capture/a": share("a", { text: "Call the plumber" }), "/capture/b": share("b", { text: "Buy a valve" }) });
    const { writes, fetch, work } = api(null);
    // The server answers the note's path as it stored it, here in another case.
    fetch.mockImplementation(
      ((inner) => async (r: Request) => {
        const response = await inner(r);
        if (r.method !== "PUT" || !r.url.includes("/api/notes/")) return response;
        const body = (await response.clone().json()) as { path: string };
        work.tree = { ...workTree, root: { ...workTree.root, notes: [...workTree.root.notes, { name: "IDEAS.md", path: "/Work/IDEAS.md", kind: "note" }] } };
        return json(200, { ...body, path: body.path.replace("Ideas.md", "IDEAS.md") });
      })(fetch.getMockImplementation()!),
    );
    renderApp("/capture");

    await userEvent.click(await screen.findByRole("button", { name: "New note…" }));
    await userEvent.type(screen.getByLabelText("Name"), "Ideas");
    await userEvent.click(screen.getByRole("button", { name: "Use this name" }));
    await userEvent.click(screen.getByRole("button", { name: "Save to Work › Ideas" }));

    expect(await screen.findByText(/^Saved to Work › /)).toBeInTheDocument();
    expect(writes.map((w) => w.path)).toEqual(["/Work/Ideas.md", "/Work/IDEAS.md"]);
    expect(stored()).toEqual({ Work: ["IDEAS.md"] });
  });

  it("keeps Save from being pressed while the vault's remembered notes can't be checked yet", async () => {
    recent({ Work: ["Projects/Pump.md"] });
    plumber();
    let release = () => {};
    api(null, vaults, {}, { tree: workTree, gate: new Promise<void>((r) => (release = r)) });
    renderApp("/capture");

    expect(await screen.findByRole("button", { name: "Save to Work › Inbox" })).toBeDisabled();
    release();
    expect(await screen.findByRole("button", { name: "Save to Work › Pump" })).toBeEnabled();
  });

  it("names the new note as the server would take it, and refuses a name it wouldn't", async () => {
    plumber();
    const { writes } = api(null);
    renderApp("/capture");
    await userEvent.click(await screen.findByRole("button", { name: "New note…" }));
    await userEvent.type(screen.getByLabelText("Name"), "CON");
    await userEvent.click(screen.getByRole("button", { name: "Use this name" }));
    expect(screen.getByText(/That name can't be used/)).toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText("Name"));
    await userEvent.type(screen.getByLabelText("Name"), "Cafe\u0301");
    await userEvent.click(screen.getByRole("button", { name: "Use this name" }));
    await userEvent.click(screen.getByRole("button", { name: "Save to Work › Caf\u00e9" }));
    expect(await screen.findByText("Saved to Work › Caf\u00e9.md")).toBeInTheDocument();
    expect(writes.map((w) => w.path)).toEqual(["/Work/Caf\u00e9.md"]);
  });
});

describe("shares and the capture vault at the end of a session (L10-12)", () => {
  const stubDelete = () => {
    const deleted: string[] = [];
    vi.stubGlobal("caches", { delete: async (name: string) => (deleted.push(name), true) });
    return deleted;
  };

  it.each([
    ["a sign-out", () => useSession.getState().signOut()],
    ["a session that ended", () => useSession.getState().end()],
    ["another user's sign-in", () => useSession.getState().signedIn({ user: { ...user, id: "u2", username: "bob" }, previousSignInAt: null })],
  ])("go with %s", async (_, next) => {
    useSession.getState().signedIn({ user, previousSignInAt: null });
    localStorage.setItem("kumbu.capture.vault", '"Work"');
    const deleted = stubDelete();
    next();
    await vi.waitFor(() => expect(deleted).toEqual([CAPTURE_CACHE]));
    expect(localStorage.getItem("kumbu.capture.vault")).toBeNull();
  });

  it("stay when the same user's offline sign-in meets the session online", () => {
    useSession.getState().signedIn({ user: { ...user, id: "" }, previousSignInAt: null });
    localStorage.setItem("kumbu.capture.vault", '"Work"');
    const deleted = stubDelete();
    useSession.getState().signedIn({ user, previousSignInAt: null });
    expect(deleted).toEqual([]);
    expect(localStorage.getItem("kumbu.capture.vault")).toBe('"Work"');
  });
});
