// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PdfStatus } from "../../attachments/PdfPages";
import { useEditor } from "../../state/editor";
import { useSession } from "../../state/session";
import { aiInfo, aiVault, autoResolved, noModel } from "../../test/ai";
import { fakeApi, json, renderApp, user } from "../../test/app";
import type { DocumentDraft, DocumentJob } from "./api";

// The viewer's pages need a worker; what the dialog asks of them is how many there are.
const pdf = vi.hoisted(() => ({ pages: 42 }));
vi.mock("../../attachments/PdfPages", () => ({
  default: function Pages({ onStatus }: { onStatus(status: PdfStatus): void }) {
    useEffect(() => {
      // Once the document is read, as the real one.
      const timer = setTimeout(() => onStatus({ page: 1, pages: pdf.pages, zoom: 1 }));
      return () => clearTimeout(timer);
    }, [onStatus]);
    return null;
  },
}));

const { createObjectURL, revokeObjectURL } = URL;
beforeEach(() => {
  URL.createObjectURL = vi.fn(() => "blob:file");
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  pdf.pages = 42;
  cleanup();
  useSession.getState().reset();
  useEditor.getState().reset();
  URL.createObjectURL = createObjectURL;
  URL.revokeObjectURL = revokeObjectURL;
});

const path = "/Work/manuals/Pump.pdf";
const draft: DocumentDraft = {
  note: { name: "Pump", text: "# Pump\n\nAll in one.\n" },
  folder: [
    { name: "Pump", text: "# Pump\n\nThe overview.\n" },
    { name: "01 Safety", text: "# Safety\n\nSwitch it off first.\n" },
  ],
  unread: [],
  pictures: 0,
  begun: null,
  saving: false,
};
const running: DocumentJob = { id: "j1", state: "running", reason: null, until: null, vault: "Work", path, first: 1, last: 42, read: 8, level: "quick", at: "2026-12-22T09:00:00Z", expiresAt: "2027-01-21T09:00:00Z", draft: null, result: null };
const done: DocumentJob = { ...running, state: "done", read: 42, draft };

const lines = (...frames: object[]) => new Response(frames.map((f) => JSON.stringify(f) + "\n").join(""), { headers: { "Content-Type": "application/x-ndjson" } });

const untold = { error: "Text would go to Anthropic for the first time.", type: "anthropic", code: "ai-provider-untold" };

function server({ job = running as DocumentJob | null, vault = {}, aiOf = aiVault as object, accept = [{ t: "done", path: "/Work/manuals/Pump/Pump.md", missing: 0 }] as object[], start = () => json(200, { id: "j1" }), told = null as string[] | null, kind = undefined as string | undefined } = {}) {
  const now = { job, polls: 0, aiRead: false };
  const sent: { what: string; body?: unknown }[] = [];
  const folder = (name: string, at: string, folders: object[] = [], notes: object[] = []) => ({ name, path: at, folders, notes });
  fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [{ id: "v1", name: "Work", notes: 1, embeddings: "internal", pending: false, canWrite: true, level: "owner", readOnlyMine: false, readOnlyOwner: false, notForAi: false, kind, ...vault }]),
    "GET /api/embeddings": () => json(200, []),
    "GET /api/vaults/Work/tree": () =>
      json(200, { damaged: 0, root: folder("Work", "/Work", [folder("manuals", "/Work/manuals", [], [{ name: "Pump.pdf", path, size: 10, kind: "pdf", mediaType: "application/pdf" }]), folder("Notes", "/Work/Notes")]) }),
    "GET /api/version/*": () => json(200, { path, version: "p1", lastWriter: "ada", lastWriteAt: "2026-12-08T09:00:00Z", lastWriterKind: "person", kind: "pdf", mediaType: "application/pdf", size: 10 }),
    "GET /api/ai": () => ((now.aiRead = true), json(200, aiInfo)),
    "GET /api/ai/vaults/Work": () => json(200, aiOf),
    "POST /api/ai/documents": async (r) => (sent.push({ what: "start", body: await r.json() }), start()),
    "GET /api/ai/documents/j1": () => (now.polls++, now.job ? json(200, now.job) : json(404, { error: "There is no such job." })),
    "PATCH /api/account/settings": async (r) => (told?.push(...((await r.json()) as { providersTold: string[] }).providersTold), json(200, {})),
    "POST /api/ai/documents/j1/resume": () => {
      sent.push({ what: "resume" });
      if (told?.length === 0) return json(409, untold);
      now.job = { ...running, state: "waiting" };
      return new Response(null, { status: 204 });
    },
    "POST /api/ai/documents/j1/accept": async (r) => {
      sent.push({ what: "accept", body: await r.json() });
      if (accept.some((f) => (f as { t: string }).t === "done")) now.job = { ...done, state: "saved", draft: null, result: "/Work/manuals/Pump/Pump.md" };
      return lines(...accept);
    },
    "DELETE /api/ai/documents/j1": () => (sent.push({ what: "delete" }), new Response(null, { status: 204 })),
    "GET /*": () => json(404, { error: "Not here" }),
  });
  return { now, sent };
}

async function openDialog() {
  renderApp(["/", `/view${path}`]);
  const viewer = within(await screen.findByRole("dialog", { name: "Pump.pdf" }));
  await userEvent.click(await viewer.findByRole("button", { name: "AI" }));
  const item = within(await screen.findByRole("menu", { name: "AI" })).getByRole("menuitem", { name: /^Notes from this PDF…/ });
  await waitFor(() => expect(item).toBeEnabled());
  expect(item).toHaveTextContent("Quick · Claude Haiku 5.5");
  await userEvent.click(item);
  return within(await screen.findByRole("dialog", { name: "Notes from this PDF" }));
}
const type = async (field: HTMLElement, value: string) => {
  await userEvent.clear(field);
  await userEvent.type(field, value);
};
const page = async () => within(await screen.findByRole("dialog", { name: "Notes from a PDF" }));
const open = () => renderApp(["/", "/documents/j1"]);

describe("notes from a PDF: the dialog (understanding documents design §3.1)", () => {
  it("starts with all pages at the quick level, says about how much it is, and leads to the job", async () => {
    const { sent } = server();
    const dialog = await openDialog();
    expect(dialog.getByRole("status")).toHaveTextContent("42 pages, about 252,000 tokens.");
    await userEvent.click(dialog.getByRole("button", { name: "Balanced" }));
    await type(dialog.getByLabelText("First page"), "3");
    await type(dialog.getByLabelText("Last page"), "3");
    expect(dialog.getByRole("status")).toHaveTextContent("1 page, about 6,000 tokens.");
    await userEvent.click(dialog.getByRole("button", { name: "Start" }));
    expect(await (await page()).findByText("Reading: 8 of 42")).toBeInTheDocument();
    expect(sent).toEqual([{ what: "start", body: { vault: "Work", path: "manuals/Pump.pdf", version: "p1", first: 3, last: 3, level: "balanced" } }]);
  });

  it("asks before the pages go to a provider she wasn't told of, and starts after the yes", async () => {
    const told: string[] = [];
    const { sent } = server({ start: () => (told.length ? json(200, { id: "j1" }) : json(409, untold)), told });
    const dialog = await openDialog();
    await userEvent.click(dialog.getByRole("button", { name: "Start" }));
    const asked = within(await screen.findByRole("dialog", { name: "This PDF goes to Anthropic" }));
    expect(dialog.queryByRole("alert")).toBeNull();
    await userEvent.click(asked.getByRole("button", { name: "Send to Anthropic" }));
    expect(await (await page()).findByText("Reading: 8 of 42")).toBeInTheDocument();
    expect([told, sent.length]).toEqual([["anthropic"], 2]);
  });

  it("takes only pages the PDF has, and 300 at once", async () => {
    pdf.pages = 500;
    server();
    const dialog = await openDialog();
    expect(dialog.getByLabelText("Last page")).toHaveValue(300);
    const start = dialog.getByRole("button", { name: "Start" });
    for (const [first, last, why] of [
      ["1", "301", "At most 300 pages at once; make notes of the rest afterwards."],
      ["400", "501", "The pages are 1 to 500."],
      ["9", "8", "The pages are 1 to 500."],
      ["0", "8", "The pages are 1 to 500."],
      ["1.5", "8", "The pages are 1 to 500."],
    ]) {
      await type(dialog.getByLabelText("First page"), first);
      await type(dialog.getByLabelText("Last page"), last);
      expect(dialog.getByRole("status")).toHaveTextContent(why);
      expect(start).toBeDisabled();
    }
    await type(dialog.getByLabelText("First page"), "201");
    await type(dialog.getByLabelText("Last page"), "500");
    expect(start).toBeEnabled();
  });

  it("opens where only the level last used has no model", async () => {
    server({ aiOf: { ...aiVault, resolvedVision: { ...autoResolved, quick: noModel("None of your models can read pictures.") } } });
    renderApp(["/", `/view${path}`]);
    await userEvent.click(await within(await screen.findByRole("dialog", { name: "Pump.pdf" })).findByRole("button", { name: "AI" }));
    const item = within(await screen.findByRole("menu", { name: "AI" })).getByRole("menuitem", { name: /^Notes from this PDF…/ });
    await waitFor(() => expect(item).toBeEnabled());
  });

  it("says why a level can't run, and what the server refuses", async () => {
    server({ aiOf: { ...aiVault, resolvedVision: { ...autoResolved, thorough: noModel("None of your models can read pictures.") } }, start: () => json(413, { error: "This PDF is too large." }) });
    const dialog = await openDialog();
    await userEvent.click(dialog.getByRole("button", { name: "Thorough" }));
    expect(dialog.getByText("None of your models can read pictures.")).toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "Start" })).toBeDisabled();
    await userEvent.click(dialog.getByRole("button", { name: "Quick" }));
    await userEvent.click(dialog.getByRole("button", { name: "Start" }));
    expect(await dialog.findByText("This PDF is too large.")).toBeInTheDocument();
  });

  it.each([
    ["on a drive", { kind: "webdav" }],
    ["where she only reads", { vault: { canWrite: false, level: "read" } }],
  ])("isn't offered %s", async (_, given) => {
    const { now } = server(given);
    renderApp(["/", `/view${path}`]);
    const viewer = within(await screen.findByRole("dialog", { name: "Pump.pdf" }));
    await viewer.findByText("Page 1 / 42");
    await waitFor(() => expect(now.aiRead).toBe(true));
    await waitFor(() => expect(viewer.queryByRole("button", { name: "AI" })).not.toBeInTheDocument());
  });
});

describe("notes from a PDF: the job's page", () => {
  it("shows how far it is, and the draft once it is done", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { now } = server();
      open();
      const job = await page();
      expect(await job.findByRole("progressbar", { name: "Pages read" })).toHaveAttribute("aria-valuenow", "8");
      now.job = done;
      await vi.advanceTimersByTimeAsync(2100);
      expect(await job.findByRole("heading", { name: "Ready to review" })).toBeInTheDocument();
      expect(job.queryByRole("progressbar")).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ["budget", { until: "2027-01-01T00:00:00Z" }, /budget on this server is used up until/],
    ["provider", {}, /The provider didn’t answer/],
    ["model", {}, /No model you can use/],
    ["fault", {}, /Something went wrong on the server/],
    ["restarted", {}, /The server was restarted/],
    ["signed-out", {}, /You signed out/],
  ])("says why it is paused (%s) and goes on", async (reason, more, sentence) => {
    const { sent } = server({ job: { ...running, state: "paused", reason, ...more } });
    open();
    const job = await page();
    expect(await job.findByText(sentence)).toBeInTheDocument();
    await userEvent.click(job.getByRole("button", { name: "Go on" }));
    expect(await job.findByRole("heading", { name: "Waiting for its turn" })).toBeInTheDocument();
    expect(sent).toEqual([{ what: "resume" }]);
  });

  it("asks where the next pages would go to a provider she wasn't told of, and goes on after the yes", async () => {
    const told: string[] = [];
    const { sent } = server({ job: { ...running, state: "paused", reason: "untold" }, told });
    open();
    const job = await page();
    expect(await job.findByText(/a provider Kumbu² hasn’t asked you about yet/)).toBeInTheDocument();
    await userEvent.click(job.getByRole("button", { name: "Go on" }));
    await userEvent.click(within(await screen.findByRole("dialog", { name: "This PDF goes to Anthropic" })).getByRole("button", { name: "Send to Anthropic" }));
    expect(await job.findByRole("heading", { name: "Waiting for its turn" })).toBeInTheDocument();
    expect([told, sent]).toEqual([["anthropic"], [{ what: "resume" }, { what: "resume" }]]);
  });

  it.each([
    ["unreadable", /couldn’t be read/, true],
    ["gone", /changed, moved or deleted/, false],
    ["not-for-ai", /Not for AI now/, true],
    ["refused", /isn’t allowed there now/, true],
  ])("says why it failed (%s), and is removed", async (reason, sentence, there) => {
    const { sent } = server({ job: { ...running, state: "failed", reason } });
    open();
    const job = await page();
    expect(await job.findByText(sentence)).toBeInTheDocument();
    expect(!!job.queryByRole("link", { name: "Open the PDF" })).toBe(there);
    await userEvent.click(job.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Notes from a PDF" })).not.toBeInTheDocument());
    expect(sent).toEqual([{ what: "delete" }]);
  });

  it("asks before what has been read is thrown away, and not before", async () => {
    const { sent, now } = server();
    open();
    const job = await page();
    await userEvent.click(await job.findByRole("button", { name: "Cancel" }));
    const ask = within(await screen.findByRole("dialog", { name: "Throw away what has been read?" }));
    await userEvent.click(ask.getByRole("button", { name: "Keep it" }));
    expect(sent).toEqual([]);
    now.job = { ...running, state: "waiting", read: 0 };
    cleanup();
    open();
    await userEvent.click(await (await page()).findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(sent).toEqual([{ what: "delete" }]));
  });

  it("saves a note per chapter into the folder chosen, and opens the notes", async () => {
    const { sent } = server({ job: done, accept: [{ t: "progress", done: 1, total: 2 }, { t: "done", path: "/Work/manuals/Pump/Pump.md", missing: 1 }] });
    const router = open();
    const job = await page();
    // Beyond 30 pages with two chapters: a folder is suggested, its overview shown first.
    expect(await job.findByRole("button", { name: "A note per chapter (2)" })).toHaveAttribute("aria-pressed", "true");
    expect(job.getByText("The overview.")).toBeInTheDocument();
    await userEvent.click(job.getByRole("button", { name: "01 Safety" }));
    expect(job.getByText("Switch it off first.")).toBeInTheDocument();
    const folder = job.getByLabelText("Folder");
    expect(folder).toHaveValue("/Work/manuals");
    await waitFor(() => expect(within(folder).getAllByRole("option")).toHaveLength(3));
    await userEvent.selectOptions(folder, "/Work");
    await userEvent.click(job.getByRole("button", { name: "Save notes" }));
    expect(await job.findByRole("heading", { name: "Saved" })).toBeInTheDocument();
    expect(job.getByText(/Pictures that couldn’t be saved: 1/)).toBeInTheDocument();
    expect(sent).toEqual([{ what: "accept", body: { form: "folder", folder: "" } }]);
    await userEvent.click(job.getByRole("link", { name: "Open the notes" }));
    expect(router.state.location.pathname).toBe("/notes/Work/manuals/Pump/Pump.md");
  });

  it("suggests one note for a short PDF, offers no other form without chapters, and names what couldn't be read", async () => {
    server({ job: { ...done, last: 12, read: 12 } });
    open();
    expect(await (await page()).findByRole("button", { name: "One note" })).toHaveAttribute("aria-pressed", "true");
    cleanup();
    server({ job: { ...done, draft: { ...draft, folder: null, unread: [3, 7], pictures: 4 } } });
    open();
    const job = await page();
    expect(await job.findByText("All in one.")).toBeInTheDocument();
    expect(job.queryByRole("group", { name: "Save as" })).not.toBeInTheDocument();
    expect(job.getByText("Couldn’t be read, and marked in the text: page 3 and 7.")).toBeInTheDocument();
    expect(job.getByText("Pictures that come with saving: 4.")).toBeInTheDocument();
  });

  it("says what stopped the saving, and goes on with the form and folder it began with", async () => {
    const { now } = server({ job: done, accept: [{ t: "progress", done: 1, total: 2 }, { t: "error", error: "The vault is full." }] });
    open();
    const job = await page();
    await job.findByRole("heading", { name: "Ready to review" });
    now.job = { ...done, draft: { ...draft, begun: { form: "folder", folder: "Notes" } } };
    await userEvent.click(job.getByRole("button", { name: "Save notes" }));
    expect(await job.findByText("The vault is full.")).toBeInTheDocument();
    expect(await job.findByText(/Saving stopped halfway/)).toBeInTheDocument();
    expect(job.getByLabelText("Folder")).toBeDisabled();
    expect(job.getByLabelText("Folder")).toHaveValue("/Work/Notes");
    expect(job.getByRole("button", { name: "Save notes" })).toBeEnabled();
  });

  it("offers only a note per chapter for a text too long for one note", async () => {
    server({ job: { ...done, last: 12, draft: { ...draft, note: null } } });
    open();
    const job = await page();
    expect(await job.findByText("The overview.")).toBeInTheDocument();
    expect(job.queryByRole("group", { name: "Save as" })).not.toBeInTheDocument();
  });

  it("waits for a saving that goes on elsewhere", async () => {
    server({ job: { ...done, draft: { ...draft, saving: true, begun: { form: "note", folder: "Notes" } } } });
    open();
    const job = await page();
    expect(await job.findByText("Saving…")).toBeInTheDocument();
    expect(job.queryByText(/stopped halfway/)).not.toBeInTheDocument();
    for (const name of ["Save notes", "Discard"]) expect(job.getByRole("button", { name })).toBeDisabled();
  });

  it("says that the connection broke, and saves again", async () => {
    server({ job: done, accept: [{ t: "progress", done: 1, total: 2 }] });
    open();
    const job = await page();
    await userEvent.click(await job.findByRole("button", { name: "Save notes" }));
    expect(await job.findByText(/The connection broke off/)).toBeInTheDocument();
    expect(job.getByRole("button", { name: "Save notes" })).toBeEnabled();
  });

  it("shows nothing more of a job that is gone, and stops asking", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { now } = server();
      open();
      const job = await page();
      await job.findByText("Reading: 8 of 42");
      now.job = null;
      await vi.advanceTimersByTimeAsync(2100);
      expect(await job.findByText("There is no such job.")).toBeInTheDocument();
      expect(job.queryByText("Reading: 8 of 42")).not.toBeInTheDocument();
      const { polls } = now;
      await vi.advanceTimersByTimeAsync(6000);
      expect(now.polls).toBe(polls);
    } finally {
      vi.useRealTimers();
    }
  });

  it("says that there is no such job", async () => {
    server({ job: null });
    open();
    expect(await (await page()).findByText("There is no such job.")).toBeInTheDocument();
  });
});
