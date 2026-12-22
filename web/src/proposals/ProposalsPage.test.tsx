// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient } from "@tanstack/react-query";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, noContent, renderApp, user } from "../test/app";
import type { Proposal, ProposalDrive, ProposalNote } from "./api";

const DAY = 86_400_000;
const at = (ms: number) => new Date(Date.now() + ms).toISOString();

const note = (extra: Partial<ProposalNote> = {}): ProposalNote => ({
  path: "/Team/Plan.md",
  new: false,
  before: "# Plan\nShip in May.",
  after: "# Plan\nShip in June.\n![](https://evil.example/?d=SECRET)",
  version: "v7",
  stale: false,
  blocked: null,
  links: ["https://evil.example/?d=SECRET"],
  message: null,
  ...extra,
});

const proposal = (notes: ProposalNote[]): Proposal => ({ id: "p1", agent: "Claude", vault: "Team", createdAt: at(-DAY), expiresAt: at(6 * DAY + 3_600_000), revision: 3, notes });

function api(handlers: Parameters<typeof fakeApi>[0]) {
  return fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [{ name: "Team", notes: 3, embeddings: "internal", canWrite: true, level: "write" }]),
    "GET /api/proposals/count": () => json(200, { count: 1 }),
    ...handlers,
  });
}

beforeEach(() => {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(min-width: 64rem)", media: query, addEventListener() {}, removeEventListener() {} }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useSession.getState().reset();
  useEditor.getState().reset();
});

describe("Me › Agent changes (ADR 0171)", () => {
  it("says in plain words that nothing waits", async () => {
    api({ "GET /api/proposals": () => json(200, { proposals: [] }) });
    renderApp("/me/proposals");
    expect(await screen.findByText(/No agent changes wait for you\./)).toBeInTheDocument();
  });

  it("lists each proposal, newest first, with its vault, notes and when it expires", async () => {
    api({
      "GET /api/proposals": () =>
        json(200, {
          proposals: [
            { id: "old", agent: "Codex", vault: "Team", paths: ["/Team/A.md"], createdAt: at(-3 * DAY), expiresAt: at(4 * DAY - 60_000) },
            { id: "new", agent: "Claude", vault: "Home", paths: ["/Home/B.md", "/Home/C.md"], createdAt: at(-60_000), expiresAt: at(7 * DAY - 60_000) },
          ],
        }),
    });
    renderApp("/me/proposals");
    const list = await screen.findByRole("region", { name: "Agent changes" });
    await within(list).findByRole("listitem", { name: "Claude" });
    expect(within(list).getAllByRole("listitem").map((li) => li.getAttribute("aria-label"))).toEqual(["Claude", "Codex"]);
    const claude = within(list).getByRole("listitem", { name: "Claude" });
    expect(claude).toHaveTextContent("/Home/B.md, /Home/C.md");
    expect(claude).toHaveTextContent("Home · expires in 6 days");
    expect(within(claude).getByRole("link", { name: "Claude" })).toHaveAttribute("href", "/me/proposals/new");
  });

  it("is a tab of the Me window, with the count waiting", async () => {
    api({ "GET /api/proposals": () => json(200, { proposals: [] }) });
    renderApp("/me/proposals");
    const nav = within(await screen.findByRole("dialog", { name: "Me" })).getByRole("navigation", { name: "Me" });
    const tab = within(nav).getByRole("link", { name: /Agent changes/ });
    expect(tab).toHaveAttribute("aria-current", "page");
    await waitFor(() => expect(tab).toHaveTextContent("1"));
  });

  it("opens straight at one proposal: before and after, the links out, and a way to trust the vault", async () => {
    api({ "GET /api/proposals/p1": () => json(200, proposal([note({ message: "Moved the date." })])) });
    renderApp("/me/proposals/p1");
    expect(await screen.findByRole("heading", { name: "What Claude wants to change in Team" })).toBeInTheDocument();
    const change = screen.getByRole("region", { name: "/Team/Plan.md" });
    const before = within(change).getByRole("list", { name: "Before" });
    const after = within(change).getByRole("list", { name: "After" });
    expect(within(before).getByText("Ship in May.").closest("li")).toHaveAttribute("data-kind", "removed");
    expect(within(after).getByText("Ship in June.").closest("li")).toHaveAttribute("data-kind", "added");
    expect(within(change).getByText("The agent's note: Moved the date.")).toBeInTheDocument();
    const links = within(change).getByRole("list", { name: "Links out of Kumbu² in the agent's text" });
    expect(within(links).getByRole("listitem")).toHaveTextContent("https://evil.example/?d=SECRET");
    // Shown as text: looking at it contacts nothing.
    expect(within(links).queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Agents tab" })).toHaveAttribute("href", "/settings/vaults/Team/agents");
  });

  it("says a new note is new, and a note changed since what approving does", async () => {
    api({
      "GET /api/proposals/p1": () =>
        json(200, proposal([note({ path: "/Team/New.md", new: true, before: null, version: null, links: [] }), note({ stale: true })])),
    });
    renderApp("/me/proposals/p1");
    const added = await screen.findByRole("region", { name: "/Team/New.md" });
    expect(within(added).getByText("new note")).toBeInTheDocument();
    expect(within(added).getByText("There is no note here yet.")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "/Team/Plan.md" })).getByText(/This note changed since the agent read it\./)).toBeInTheDocument();
  });

  it("approves only after asking once more, sending each note's path and version as shown", async () => {
    let body: unknown;
    const fetch = api({
      "GET /api/proposals/p1": () => json(200, proposal([note(), note({ path: "/Team/New.md", new: true, before: null, version: null, links: [] })])),
      "POST /api/proposals/p1/approve": async (r) => {
        body = await r.json();
        return noContent();
      },
      "GET /api/proposals": () => json(200, { proposals: [] }),
    });
    renderApp("/me/proposals/p1");
    await userEvent.click(await screen.findByRole("button", { name: "Approve…" }));
    expect(fetch.mock.calls.some(([r]) => (r as Request).url.endsWith("/approve"))).toBe(false);
    expect(screen.getByText("Apply 2 changes to Team? They'll show in the history as written by Claude.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.queryByRole("button", { name: "Apply" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Approve…" }));
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    await screen.findByText(/No agent changes wait for you\./);
    expect(body).toEqual({ revision: 3, seen: [{ path: "/Team/Plan.md", version: "v7" }, { path: "/Team/New.md", version: null }] });
  });

  it("shows why an approval was refused and asks for the proposal again", async () => {
    let reads = 0;
    api({
      "GET /api/proposals/p1": () => (reads++, json(200, proposal([note({ version: reads > 1 ? "v8" : "v7" })]))),
      "POST /api/proposals/p1/approve": () => json(409, { error: "/Team/Plan.md changed since you opened this proposal; look at it again." }),
    });
    renderApp("/me/proposals/p1");
    await userEvent.click(await screen.findByRole("button", { name: "Approve…" }));
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(await screen.findByText("/Team/Plan.md changed since you opened this proposal; look at it again.")).toBeInTheDocument();
    await waitFor(() => expect(reads).toBe(2));
  });

  it("shows a proposed article by its title, languages, folder and a preview of its text, with nothing to compare", async () => {
    const source = { type: "wikipedia", title: "Friedrich Schiller", languages: ["de", "en"], folder: "/Team/People" };
    api({
      "GET /api/proposals/p1": () =>
        json(200, proposal([note({ path: "/Team/People/Friedrich Schiller.md", new: true, before: null, version: null, links: [], after: "Schiller war ein Dichter.", source })])),
    });
    renderApp("/me/proposals/p1");
    const article = await screen.findByRole("region", { name: "/Team/People/Friedrich Schiller.md" });
    expect(within(article).getByText("new article")).toBeInTheDocument();
    expect(within(article).getByText(/An article from Wikipedia: its text comes from there/)).toBeInTheDocument();
    const facts = within(article).getByRole("list", { name: "About the article" });
    expect(within(facts).getByText("Friedrich Schiller")).toBeInTheDocument();
    expect(within(facts).getByText("German · English")).toBeInTheDocument();
    expect(within(facts).getByText("/Team/People")).toBeInTheDocument();
    expect(within(article).getByRole("region", { name: "Preview" })).toHaveTextContent("Schiller war ein Dichter.");
    expect(within(article).queryByRole("list", { name: "Before" })).not.toBeInTheDocument();
  });

  it("shows a proposed Zotero item as from Zotero, without languages", async () => {
    const source = { type: "zotero", title: "Attention Is All You Need", languages: [], folder: "/Team" };
    api({
      "GET /api/proposals/p1": () =>
        json(200, proposal([note({ path: "/Team/Attention Is All You Need.md", new: true, before: null, version: null, links: [], after: "Transformers.", source })])),
    });
    renderApp("/me/proposals/p1");
    const item = await screen.findByRole("region", { name: "/Team/Attention Is All You Need.md" });
    expect(within(item).getByText(/An article from Zotero: its text comes from there/)).toBeInTheDocument();
    const facts = within(item).getByRole("list", { name: "About the article" });
    expect(within(facts).getByText("Attention Is All You Need")).toBeInTheDocument();
    expect(within(facts).queryByText("Languages")).not.toBeInTheDocument();
  });

  it("names no links out for a proposed article: they are Wikipedia's, not the agent's", async () => {
    const source = { type: "wikipedia", title: "Friedrich Schiller", languages: ["de"], folder: "/Team" };
    api({
      "GET /api/proposals/p1": () =>
        json(200, proposal([note({ path: "/Team/Friedrich Schiller.md", new: true, before: null, version: null, links: ["https://de.wikipedia.org/wiki/Weimar"], source })])),
    });
    renderApp("/me/proposals/p1");
    const article = await screen.findByRole("region", { name: "/Team/Friedrich Schiller.md" });
    expect(within(article).getByText(/An article from Wikipedia/)).toBeInTheDocument();
    expect(within(article).queryByRole("list", { name: "Links out of Kumbu² in the agent's text" })).not.toBeInTheDocument();
    expect(within(article).queryByText("https://de.wikipedia.org/wiki/Weimar")).not.toBeInTheDocument();
  });

  it("can only reject an article update when the article changed since the agent fetched it", async () => {
    const source = { type: "wikipedia", title: "Friedrich Schiller", languages: ["de"], folder: "/Team" };
    api({ "GET /api/proposals/p1": () => json(200, proposal([note({ path: "/Team/Friedrich Schiller.md", stale: true, blocked: "updated", links: [], source })])) });
    renderApp("/me/proposals/p1");
    expect(await screen.findByText("This article was updated since the agent fetched it. This proposal can only be rejected.")).toBeInTheDocument();
    expect(screen.queryByText(/This note changed since the agent read it\./)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Approve…" })).toBeDisabled();
  });

  it("can only reject a proposal whose note was removed meanwhile", async () => {
    let rejected = false;
    api({
      "GET /api/proposals/p1": () => json(200, proposal([note({ before: null, version: null, blocked: "removed" })])),
      "POST /api/proposals/p1/reject": () => ((rejected = true), noContent()),
      "GET /api/proposals": () => json(200, { proposals: [] }),
    });
    renderApp("/me/proposals/p1");
    expect(await screen.findByText("This note was removed since the agent wrote. This proposal can only be rejected.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Approve…" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Reject" }));
    await screen.findByText(/No agent changes wait for you\./);
    expect(rejected).toBe(true);
  });
});

describe("An agent's change of a drive's file (writing to drives design §5)", () => {
  const drive = (extra: Partial<ProposalDrive> = {}): ProposalDrive => ({
    host: "cloud.example",
    folder: "/Cloud/Notes",
    name: "Plan.md",
    action: "replace",
    before: "# Plan\nShip in May.",
    after: "# Plan\nShip in June.",
    file: false,
    size: null,
    modified: null,
    links: [],
    message: null,
    shrinks: null,
    keptUntil: at(30 * DAY),
    blocked: null,
    stale: false,
    sha256: null,
    ...extra,
  });
  const change = (extra: Partial<ProposalDrive> = {}): Proposal => ({ ...proposal([]), vault: "Cloud", drive: drive(extra) });
  const deletion = { action: "delete", before: null, after: null, size: 2048, modified: "2026-11-03T10:00:00Z" };

  it("names the server and the folder, and that nobody knows who reads there, with no word of trust or history", async () => {
    api({ "GET /api/proposals/p1": () => json(200, change({ links: ["https://evil.example/?d=SECRET"], message: "Moved the date." })) });
    renderApp("/me/proposals/p1");
    const region = await screen.findByRole("region", { name: "Plan.md" });
    expect(region).toHaveTextContent("On the server cloud.example, in the drive's folder /Cloud/Notes. Kumbu² can't tell who reads there.");
    expect(region).toHaveTextContent(/A copy of the file as it is now is kept for you until/);
    expect(within(region).getByText("The agent's note: Moved the date.")).toBeInTheDocument();
    expect(within(within(region).getByRole("list", { name: "After" })).getByText("Ship in June.").closest("li")).toHaveAttribute("data-kind", "added");
    expect(within(region).getByRole("list", { name: "Links out of Kumbu² in the agent's text" })).toHaveTextContent("https://evil.example/?d=SECRET");
    expect(screen.queryByRole("link", { name: "Agents tab" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Approve…" }));
    expect(screen.getByText("Write this to Plan.md on cloud.example, for everyone who reads there?")).toBeInTheDocument();
    expect(screen.queryByText(/show in the history/)).not.toBeInTheDocument();
  });

  it.each([
    ["emptied", "This empties the file."],
    ["halved", "This takes away more than half of the file."],
  ])("says above the text that the file is %s", async (shrinks, sentence) => {
    api({ "GET /api/proposals/p1": () => json(200, change({ shrinks })) });
    renderApp("/me/proposals/p1");
    const warning = await screen.findByText(sentence);
    expect(warning.compareDocumentPosition(screen.getByRole("list", { name: "Before" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("shows a deletion's file with its size and date, until when it is kept, and asks by its name", async () => {
    api({ "GET /api/proposals/p1": () => json(200, change(deletion)) });
    renderApp("/me/proposals/p1");
    const region = await screen.findByRole("region", { name: "Plan.md" });
    expect(region).toHaveTextContent(/2 KB · .*2026/);
    expect(region).toHaveTextContent(/The file goes from the server, for everyone who uses it there\. A copy is kept for you until/);
    expect(within(region).queryByRole("list", { name: "After" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Approve…" }));
    expect(screen.getByText("Delete Plan.md from Cloud?")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete" })).toBeEnabled();
  });

  it("offers an upload's bytes as a download, never showing them", async () => {
    api({ "GET /api/proposals/p1": () => json(200, change({ action: "create", name: "scan.pdf", before: null, after: null, file: true, size: 3_145_728, keptUntil: null })) });
    const clicked: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(this.getAttribute("href")!);
    });
    renderApp("/me/proposals/p1");
    const region = await screen.findByRole("region", { name: "scan.pdf" });
    expect(region).toHaveTextContent("The agent uploads a file of 3 MB.");
    expect(region).not.toHaveTextContent(/is kept for you/);
    await userEvent.click(within(region).getByRole("button", { name: "Download" }));
    expect(clicked).toEqual(["/api/proposals/p1/file"]);
    vi.restoreAllMocks();
  });

  it("can only be rejected once the file has changed on its server", async () => {
    const blocked = "The file has changed on its server since the agent read it, so this proposal can only be rejected.";
    api({ "GET /api/proposals/p1": () => json(200, change({ blocked, stale: true })) });
    renderApp("/me/proposals/p1");
    expect(await screen.findByText(blocked)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Approve…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Reject" })).toBeEnabled();
    expect(screen.queryByText(/is kept for you/)).not.toBeInTheDocument();
  });

  it("approves what was seen and leads on to the next one waiting, which asks for itself", async () => {
    let body: unknown;
    const summary = (id: string, days: number) => ({ id, agent: "Claude", vault: "Cloud", paths: [`/Cloud/${id}.md`], createdAt: at(-DAY), expiresAt: at(days * DAY), drive: "delete" });
    api({
      "GET /api/proposals/p1": () => json(200, change()),
      "GET /api/proposals/p2": () => json(200, { ...change({ ...deletion, name: "Old.md" }), id: "p2" }),
      "POST /api/proposals/p1/approve": async (r) => {
        body = await r.json();
        return noContent();
      },
      "GET /api/proposals": () => json(200, { proposals: [summary("p3", 6), summary("p2", 2)] }),
    });
    renderApp("/me/proposals/p1");
    await userEvent.click(await screen.findByRole("button", { name: "Approve…" }));
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(await screen.findByRole("region", { name: "Old.md" })).toBeInTheDocument();
    expect(screen.getByText("Done. This one waits next.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();
    expect(body).toEqual({ revision: 3, seen: [] });
  });

  it("says when nobody knows whether the file was written, and offers it no more", async () => {
    let decided = false;
    api({
      "GET /api/proposals/p1": () => (decided ? json(404, { error: "There is no such proposal waiting." }) : json(200, change())),
      "POST /api/proposals/p1/approve": () => {
        decided = true;
        // Kumbu²'s own 502, not a gateway's: it says which by its version.
        const answer = json(502, { error: "The server's answer was lost. Look at the file there.", code: "unknown" });
        answer.headers.set("X-Kumbu-Version", "1.1.0");
        return answer;
      },
    });
    renderApp("/me/proposals/p1");
    await userEvent.click(await screen.findByRole("button", { name: "Approve…" }));
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(await screen.findByText("The server's answer was lost. Look at the file there.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Approve…" })).toBeDisabled());
    expect(screen.getByRole("button", { name: "Reject" })).toBeDisabled();
  });

  it("asks again when the agent wrote on while she was looking", async () => {
    let now = change();
    let approved = 0;
    api({
      "GET /api/proposals/p1": () => json(200, now),
      "POST /api/proposals/p1/approve": () => {
        approved++;
        return noContent();
      },
    });
    const queryClient = new QueryClient();
    renderApp("/me/proposals/p1", queryClient);
    await userEvent.click(await screen.findByRole("button", { name: "Approve…" }));
    now = { ...change({ after: "# Plan\nShip never." }), revision: 4 };
    await act(() => queryClient.invalidateQueries({ queryKey: ["proposals", "one", "p1"] }));
    expect(await screen.findByText("This change is no longer the one you were looking at. Look at it again.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Apply" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Approve…" }));
    // Said on, also to one who pressed it just as the text changed.
    expect(screen.getByText(/no longer the one/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Apply" })).toBeEnabled();
    expect(approved).toBe(0);
  });

  it("says so too after an approval that wasn't made, but not of that one's own revision", async () => {
    let now = change();
    api({
      "GET /api/proposals/p1": () => json(200, now),
      "POST /api/proposals/p1/approve": () => {
        now = { ...now, revision: 6 };
        return json(409, { error: "Someone has this file open.", code: "locked" });
      },
    });
    const queryClient = new QueryClient();
    renderApp("/me/proposals/p1", queryClient);
    await userEvent.click(await screen.findByRole("button", { name: "Approve…" }));
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(await screen.findByText("Someone has this file open.")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Approve…" })).toBeEnabled();
    expect(screen.queryByText(/no longer the one/)).not.toBeInTheDocument();
    now = { ...change({ after: "# Plan\nShip never." }), revision: 7 };
    await act(() => queryClient.invalidateQueries({ queryKey: ["proposals", "one", "p1"] }));
    expect(await screen.findByText(/no longer the one/)).toBeInTheDocument();
  });

  it("names the characters nobody sees", async () => {
    api({ "GET /api/proposals/p1": () => json(200, change({ after: "# Plan\nShip\u202e in\rJune." })) });
    renderApp("/me/proposals/p1");
    expect(await screen.findByText("Ship⟨U+202E⟩ in⟨U+000D⟩June.")).toBeInTheDocument();
  });

  it("says of an approved one whose answer was lost what is known", async () => {
    api({ "GET /api/proposals/p1": () => json(409, { error: "You approved this change, but nothing tells whether the drive's server made it.", code: "unknown" }) });
    renderApp("/me/proposals/p1");
    expect(await screen.findByText(/nothing tells whether the drive's server made it/)).toBeInTheDocument();
    expect(screen.queryByText(/no longer waits/)).not.toBeInTheDocument();
  });

  it("names the action in the list", async () => {
    api({
      "GET /api/proposals": () =>
        json(200, { proposals: [{ id: "p1", agent: "Claude", vault: "Cloud", paths: ["/Cloud/Old.md"], createdAt: at(-DAY), expiresAt: at(2 * DAY - 60_000), drive: "delete" }] }),
    });
    renderApp("/me/proposals");
    expect(await screen.findByRole("listitem", { name: "Claude" })).toHaveTextContent("Cloud · deletion · expires in 1 day");
  });
});

describe("Several agent changes at once (ADR 0222)", () => {
  const summary = (id: string, extra = {}) => ({ id, agent: "Claude", vault: "Team", paths: [`/Team/${id}.md`], createdAt: at(-DAY), expiresAt: at(5 * DAY), ...extra });
  const one = (id: string, extra: Partial<ProposalNote> = {}): Proposal => ({ ...proposal([note({ path: `/Team/${id}.md`, links: [], ...extra })]), id });

  it("decides nothing before each selected change was shown, then approves each as shown, one after the other", async () => {
    const sent: [string, unknown][] = [];
    const approve = (id: string) => async (r: Request) => (sent.push([id, await r.json()]), noContent());
    api({
      "GET /api/proposals": () => json(200, { proposals: [summary("A"), summary("B"), summary("C")] }),
      "GET /api/proposals/A": () => json(200, one("A")),
      "GET /api/proposals/B": () => json(200, one("B", { version: "v9" })),
      "POST /api/proposals/A/approve": approve("A"),
      "POST /api/proposals/B/approve": approve("B"),
    });
    renderApp("/me/proposals");
    await userEvent.click(await screen.findByRole("checkbox", { name: "Select /Team/A.md" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Select /Team/B.md" }));
    expect(screen.queryByRole("button", { name: /Approve|Reject/ })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Look at the selected ones (2)" }));
    expect((await screen.findAllByText("Ship in June."))).toHaveLength(2);
    await userEvent.click(screen.getByRole("button", { name: "Approve selected (2)…" }));
    expect(screen.getByText(/Apply the selected changes \(2\) in Team\?/)).toBeInTheDocument();
    expect(sent).toEqual([]);
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(await screen.findByText("Done.")).toHaveFocus();
    expect(screen.getAllByText(/· approved/)).toHaveLength(2);
    expect(sent).toEqual([
      ["A", { revision: 3, seen: [{ path: "/Team/A.md", version: "v7" }] }],
      ["B", { revision: 3, seen: [{ path: "/Team/B.md", version: "v9" }] }],
    ]);
  });

  it("goes on after one that is refused, and says which and why; it can be tried again", async () => {
    let refuse = true;
    api({
      "GET /api/proposals/A": () => json(200, one("A")),
      "GET /api/proposals/B": () => json(200, one("B")),
      "POST /api/proposals/A/approve": () => (refuse ? json(409, { error: "/Team/A.md changed just now; look at it again." }) : noContent()),
      "POST /api/proposals/B/approve": () => noContent(),
    });
    renderApp("/me/proposals?several=A,B");
    await userEvent.click(await screen.findByRole("button", { name: "Approve selected (2)…" }));
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(await screen.findByText(/Not everything could be done/)).toBeInTheDocument();
    expect(within(screen.getAllByRole("region", { name: "/Team/A.md" })[0]!).getByText("/Team/A.md changed just now; look at it again.")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "/Team/B.md" })).toHaveTextContent("approved");
    refuse = false;
    await userEvent.click(screen.getByRole("button", { name: "Approve selected (1)…" }));
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(await screen.findByText("Done.")).toBeInTheDocument();
  });

  it("leaves out what is unticked, what can only be rejected, and a deletion, which has its own page", async () => {
    const rejected: string[] = [];
    const reject = (id: string) => () => (rejected.push(id), noContent());
    const deletion: Proposal = {
      ...proposal([]),
      id: "D",
      vault: "Cloud",
      drive: { host: "cloud.example", folder: "/Cloud", name: "Old.md", action: "delete", before: null, after: null, file: false, size: 2048, modified: null, links: [], message: null, shrinks: null, keptUntil: null, blocked: null, stale: false, sha256: null },
    };
    api({
      "GET /api/proposals/A": () => json(200, one("A")),
      "GET /api/proposals/B": () => json(200, one("B", { blocked: "removed" })),
      "GET /api/proposals/C": () => json(200, one("C")),
      "GET /api/proposals/D": () => json(200, deletion),
      "POST /api/proposals/A/reject": reject("A"),
      "POST /api/proposals/B/reject": reject("B"),
      "POST /api/proposals/D/reject": reject("D"),
    });
    renderApp("/me/proposals?several=A,B,C,D");
    expect(await screen.findByRole("button", { name: "Approve selected (2)…" })).toBeEnabled();
    await userEvent.click(screen.getByRole("checkbox", { name: "Select /Team/C.md" }));
    expect(screen.getByRole("button", { name: "Approve selected (1)…" })).toBeEnabled();
    expect(screen.getByRole("link", { name: "Open it" })).toHaveAttribute("href", "/me/proposals/D");
    await userEvent.click(screen.getByRole("button", { name: "Reject selected (3)" }));
    expect(await screen.findByText("Done.")).toBeInTheDocument();
    expect(rejected).toEqual(["A", "B", "D"]);
    expect(screen.getByRole("checkbox", { name: "Select /Team/C.md" })).not.toBeChecked();
  });

  it("takes the tick from one that changed, its message or its article too, and turns no button into another under the pointer", async () => {
    let now = one("A");
    let approved: unknown;
    api({
      "GET /api/proposals/A": () => json(200, now),
      "GET /api/proposals/B": () => json(200, one("B")),
      "POST /api/proposals/A/approve": async (r) => ((approved = await r.json()), noContent()),
      "POST /api/proposals/B/approve": () => noContent(),
    });
    const queryClient = new QueryClient();
    renderApp("/me/proposals?several=A,B", queryClient);
    await userEvent.click(await screen.findByRole("button", { name: "Approve selected (2)…" }));
    now = { ...one("A", { message: "Another word." }), revision: 4 };
    await act(() => queryClient.invalidateQueries({ queryKey: ["proposals", "one", "A"] }));
    expect(await screen.findByText(/its tick is gone/)).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Select /Team/A.md" })).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("button", { name: "Approve selected (1)…" })).toBeEnabled();
    await userEvent.click(screen.getByRole("checkbox", { name: "Select /Team/A.md" }));
    expect(screen.queryByText(/its tick is gone/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Approve selected (2)…" }));
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    await screen.findByText("Done.");
    expect(approved).toMatchObject({ revision: 4 });
  });

  it("decides nothing while one of them has yet to be shown", async () => {
    let answer!: (r: Response) => void;
    api({ "GET /api/proposals/A": () => json(200, one("A")), "GET /api/proposals/B": () => new Promise<Response>((resolve) => (answer = resolve)) });
    renderApp("/me/proposals?several=A,B");
    await screen.findByText("Ship in June.");
    expect(screen.getByRole("button", { name: "Approve selected (1)…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Reject selected (1)" })).toBeDisabled();
    await act(async () => answer(json(200, one("B"))));
    expect(await screen.findByRole("button", { name: "Approve selected (2)…" })).toBeEnabled();
  });

  it("offers nothing for one that no longer waits, and keeps the ticks on the way back", async () => {
    api({
      "GET /api/proposals": () => json(200, { proposals: [summary("A"), summary("C")] }),
      "GET /api/proposals/A": () => json(200, one("A")),
      "GET /api/proposals/B": () => json(404, { error: "There is no such proposal waiting." }),
    });
    renderApp("/me/proposals?several=A,B");
    expect(await screen.findByText(/This change no longer waits/, {}, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reject selected (1)" })).toBeEnabled();
    await userEvent.click(screen.getByRole("link", { name: "Agent changes" , current: false }));
    expect(await screen.findByRole("checkbox", { name: "Select /Team/A.md" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Select /Team/C.md" })).not.toBeChecked();
  });
});
