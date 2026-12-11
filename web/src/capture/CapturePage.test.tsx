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

function api(inbox: string | null, list: unknown[] = vaults) {
  const writes: { path: string; body: unknown }[] = [];
  const fetch = fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, list),
    "GET /api/embeddings": () => json(200, []),
    "GET /api/account/calendar": () => json(200, { zone: "Europe/Vienna", serverZone: "UTC" }),
    "GET /api/vaults/Work/tree": () => json(200, { damaged: 0, root: { name: "Work", path: "/Work", notes: [], folders: [{ name: "Inbox", path: "/Work/Inbox", folders: [], notes: [{ name: "IMG_1.jpg", path: "/Work/Inbox/IMG_1.jpg", kind: "image" }] }] } }),
    "GET /api/notes/Work/Inbox.md": () => (inbox === null ? json(404, { error: "No such note" }) : json(200, { path: "/Work/Inbox.md", content: inbox, version: "v7", lastWriter: "ada", lastWriteAt: "2026-12-07T09:00:00Z" })),
    "PUT /api/notes/Work/Inbox.md": async (r) => {
      writes.push({ path: "/Work/Inbox.md", body: await r.json() });
      return json(200, { path: "/Work/Inbox.md", content: "", version: "v8", lastWriter: "ada", lastWriteAt: "2026-12-08T08:14:00Z" });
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
  return { fetch, writes };
}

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
    await userEvent.click(screen.getByRole("button", { name: "Save to Work" }));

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
    const save = await screen.findByRole("button", { name: "Save to Work" });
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
