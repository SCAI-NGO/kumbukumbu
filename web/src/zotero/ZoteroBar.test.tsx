// SPDX-License-Identifier: AGPL-3.0-or-later
// Reading a Zotero item (Zotero items design §5, §7.2): its bar says whose library its text is from, opens it in Zotero
// always, and offers Update, Update my annotations or the line for everyone else, by what the server says she may do.
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useOfflineMode } from "../offline/mode";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, noContent, renderApp, user } from "../test/app";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useOfflineMode.setState({ offline: false });
  useSession.getState().reset();
  useEditor.getState().reset();
});

const ITEM = "/Papers/Attention Is All You Need.md";
const PDF = "/Papers/.zotero/Attention Is All You Need/Attention Is All You Need.pdf";
const URL_ = "https://www.zotero.org/anna/items/ANNAITM1";
const text = "---\ntitle: Attention Is All You Need\nzotero: https://www.zotero.org/anna/items/ANNAITM1\n---\n\n# Attention Is All You Need\n\nThe dominant sequence transduction models.\n";
const entry = (path: string, extra: Record<string, unknown> = {}) => ({ name: path.split("/").at(-1)!, path, size: 10, kind: "note", mediaType: "text/markdown", ...extra });
const block = (heading: string, extra: Partial<{ mine: boolean; frozen: boolean; mayUpdate: boolean }> = {}) => ({
  heading,
  mine: false,
  frozen: false,
  mayUpdate: false,
  library: `users/${heading.length}`,
  key: `${heading.toUpperCase().padEnd(4, "X").slice(0, 4)}ITM1`,
  ...extra,
});

type State = { home: string | null; blocks: ReturnType<typeof block>[]; mayUpdateHome: boolean };

function server(
  state: State,
  { level = "owner", offered = true, answer, content = text }: { level?: string; offered?: boolean; answer?: () => Response | Promise<Response>; content?: string } = {},
) {
  const asked = { updates: [] as unknown[], removed: [] as string[], wikipedia: 0 };
  fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [{ name: "Papers", notes: 1, canWrite: level !== "read", level }]),
    "GET /api/account/wikipedia": () => json(200, { languages: ["en"], all: ["en"], offered: true }),
    "GET /api/account/zotero": () => json(200, { offered, connected: offered }),
    "GET /api/embeddings": () => json(200, []),
    "GET /api/vaults/Papers/tree": () => json(200, { damaged: 0, root: { name: "Papers", path: "/Papers", folders: [], notes: [entry(ITEM, { source: true, external: "zotero" })] } }),
    "GET /api/notes/*": () => json(200, { path: ITEM, content, version: "v1", lastWriter: "Zotero", lastWriteAt: "2026-12-03T10:12:00Z", current: true, source: true, external: "zotero" }),
    "PUT /api/notes/*": async (r) => {
      const path = decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length));
      return json(201, { path, content: "", version: "v1", lastWriter: "ada", lastWriteAt: "2026-12-12T10:00:00Z", current: true, source: false });
    },
    "GET /api/links/*": () => json(200, []),
    "GET /api/backlinks/*": () => json(200, []),
    "GET /api/changes": () => json(200, []),
    "GET /api/vaults/Papers/calendar/entry": () => json(200, { entry: null, couldntRead: null, canWrite: true }),
    "GET /api/zotero/state": (r) => {
      expect(new URL(r.url).searchParams.get("path")).toBe(ITEM);
      return answer ? answer() : json(200, { ...state, pdf: PDF, url: URL_ });
    },
    "GET /api/wikipedia/*": () => {
      asked.wikipedia++;
      return json(404, { error: "Not an article." });
    },
    "POST /api/zotero/update": async (r) => {
      asked.updates.push(await r.json());
      return json(200, [{ input: ITEM, path: ITEM, refusal: null }]);
    },
    "DELETE /api/zotero/items/blocks": (r) => {
      const query = new URL(r.url).searchParams;
      expect(query.get("path")).toBe(ITEM);
      // A block is named by its library item, never by its place, which may be stale.
      expect(query.get("block")).toBeNull();
      asked.removed.push(`${query.get("library")}/${query.get("key")}`);
      return noContent();
    },
  });
  return asked;
}

const bar = () => screen.findByRole("region", { name: "Zotero item" });

it("says whose library it is from, opens it in Zotero, and offers the home's person Update", async () => {
  const asked = server({ home: "Anna", blocks: [block("Anna", { mine: true, mayUpdate: true })], mayUpdateHome: true });
  renderApp(`/notes${ITEM}`);
  const region = await bar();

  await waitFor(() => expect(region).toHaveTextContent("Zotero item · its text is Zotero's · from Anna's library"));
  // The bar says what it is already: its Z isn't said a second time.
  expect(region.querySelector('[data-source="zotero"]')).toHaveAttribute("aria-hidden", "true");
  expect(region.querySelector('[data-source="zotero"]')).toHaveTextContent("Z");
  const open = within(region).getByRole("link", { name: /^Open in Zotero/ });
  expect(open).toHaveAttribute("href", URL_);
  expect(open).toHaveAttribute("rel", "noopener noreferrer");
  expect(within(region).queryByRole("button", { name: "Update my annotations" })).toBeNull();
  expect(within(region).queryByText("Only people with access to this work in their Zotero library can update it.")).toBeNull();

  await userEvent.click(within(region).getByRole("button", { name: "Update" }));
  await waitFor(() => expect(asked.updates).toEqual([{ path: ITEM }]));
  expect(await within(region).findByRole("status")).toHaveTextContent("Updated.");
  // Its text is Zotero's: not edited here, and Wikipedia is never asked about it.
  await waitFor(() => expect(screen.getByRole("button", { name: "Write" })).toBeDisabled());
  expect(screen.getByRole("button", { name: "Write" })).toHaveAttribute("title", "Zotero items aren't edited here.");
  expect(asked.wikipedia).toBe(0);
});

it("offers another contributor Update my annotations, and Remove my annotations on her own block only", async () => {
  const asked = server({ home: "Anna", blocks: [block("Anna"), block("Ben", { mine: true, mayUpdate: true })], mayUpdateHome: false });
  renderApp(`/notes${ITEM}`);
  const region = await bar();

  const update = await within(region).findByRole("button", { name: "Update my annotations" });
  expect(within(region).queryByRole("button", { name: "Update" })).toBeNull();
  const remove = within(region).getAllByRole("button", { name: "Remove my annotations" });
  expect(remove).toHaveLength(1);

  await userEvent.click(update);
  await waitFor(() => expect(asked.updates).toEqual([{ path: ITEM }]));
  await userEvent.click(remove[0]!);
  await waitFor(() => expect(asked.removed).toEqual(["users/3/BENXITM1"]));
});

it("tells everyone else who can update it, with Write about this, and still opens it in Zotero", async () => {
  server({ home: "Anna", blocks: [block("Anna")], mayUpdateHome: false });
  renderApp(`/notes${ITEM}`);
  const region = await bar();

  expect(await within(region).findByText("Only people with access to this work in their Zotero library can update it.")).toBeInTheDocument();
  expect(within(region).getByRole("button", { name: "Write about this" })).toBeEnabled();
  expect(within(region).getByRole("link", { name: /^Open in Zotero/ })).toHaveAttribute("href", URL_);
  expect(within(region).queryByRole("button", { name: /^Update/ })).toBeNull();
  expect(within(region).queryByRole("button", { name: "Remove my annotations" })).toBeNull();
});

it("says of a block whose person left that it isn't updated since", async () => {
  server({ home: "Anna", blocks: [block("Anna", { mine: true, mayUpdate: true }), block("Carl", { frozen: true })], mayUpdateHome: true });
  renderApp(`/notes${ITEM}`);
  const region = await bar();
  expect(await within(region).findByText("Carl · not updated since they left")).toBeInTheDocument();
  expect(within(region).queryByText("Anna · not updated since they left")).toBeNull();
});

it("offers no Remove my annotations to a reader", async () => {
  server({ home: "Anna", blocks: [block("Anna", { mine: true })], mayUpdateHome: false }, { level: "read" });
  renderApp(`/notes${ITEM}`);
  const region = await bar();
  await within(region).findByRole("link", { name: /^Open in Zotero/ });
  expect(within(region).queryByRole("button", { name: "Remove my annotations" })).toBeNull();
});

it("offers a maintainer Remove these annotations on another person's block, named by its library item", async () => {
  const asked = server({ home: "Anna", blocks: [block("Anna", { mine: true }), block("Ben"), block("Carl", { frozen: true })], mayUpdateHome: false }, { level: "maintain" });
  renderApp(`/notes${ITEM}`);
  const region = await bar();

  const theirs = await within(region).findAllByRole("button", { name: "Remove these annotations" });
  expect(theirs).toHaveLength(2);
  expect(within(region).getAllByRole("button", { name: "Remove my annotations" })).toHaveLength(1);
  // Ben's block, the second, shows its heading beside its button.
  expect(within(region).getByText("Ben")).toBeInTheDocument();
  await userEvent.click(theirs[0]!);
  await waitFor(() => expect(asked.removed).toEqual(["users/3/BENXITM1"]));
  expect(await within(region).findByText("The annotations were removed.")).toBeInTheDocument();
});

it("offers a writer no Remove these annotations on another person's block", async () => {
  server({ home: "Anna", blocks: [block("Anna"), block("Ben", { mine: true })], mayUpdateHome: false }, { level: "write" });
  renderApp(`/notes${ITEM}`);
  const region = await bar();
  await within(region).findByRole("button", { name: "Remove my annotations" });
  expect(within(region).queryByRole("button", { name: "Remove these annotations" })).toBeNull();
});

describe("Open in Zotero, always (§7.2)", () => {
  const nobody = { home: "Anna", blocks: [block("Anna")], mayUpdateHome: false };
  const open = async () => within(await bar()).findByRole("link", { name: /^Open in Zotero/ });

  it("is there from the note's own address while the state is still asked for", async () => {
    server(nobody, { answer: () => new Promise<Response>(() => {}) });
    renderApp(`/notes${ITEM}`);
    expect(await open()).toHaveAttribute("href", URL_);
  });

  it("is there when the state can't be had", async () => {
    server(nobody, { answer: () => json(502, { error: "Zotero isn't answering." }) });
    renderApp(`/notes${ITEM}`);
    expect(await open()).toHaveAttribute("href", URL_);
  });

  it("is there offline, where the state isn't asked for", async () => {
    server(nobody, { answer: () => new Promise<Response>(() => {}) });
    renderApp(`/notes${ITEM}`);
    await open();
    act(() => useOfflineMode.setState({ offline: true }));
    expect(await open()).toHaveAttribute("href", URL_);
  });

  it("goes where the state says once it is in", async () => {
    server(nobody, { answer: () => json(200, { ...nobody, pdf: PDF, url: "zotero://select/library/items/ANNAITM1" }) });
    renderApp(`/notes${ITEM}`);
    await waitFor(async () => expect(await open()).toHaveAttribute("href", "zotero://select/library/items/ANNAITM1"));
  });

  it("never leads anywhere but Zotero, whatever the note or the state say", async () => {
    server(nobody, {
      answer: () => json(200, { ...nobody, pdf: PDF, url: "https://evil.example/items/ANNAITM1" }),
      content: text.replace("https://www.zotero.org/anna/items/ANNAITM1", "https://zotero.org.evil.example/x"),
    });
    renderApp(`/notes${ITEM}`);
    await within(await bar()).findByText("Only people with access to this work in their Zotero library can update it.");
    expect(within(await bar()).queryByRole("link", { name: /^Open in Zotero/ })).toBeNull();
  });
});
