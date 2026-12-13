// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient } from "@tanstack/react-query";
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { strToU8, zipSync } from "fflate";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";
import { versionOf } from "./readImport";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useSession.getState().reset();
  useEditor.getState().reset();
});

const zipFile = (entries: Record<string, string>, name = "Kumbu² export 2026-10-26.zip") =>
  new File([zipSync(Object.fromEntries(Object.entries(entries).map(([k, v]) => [k, strToU8(v)])))], name, { type: "application/zip" });

interface Upload {
  vault: string;
  files: { path: string; content: string }[];
  onConflict: string;
}

/** Work exists with a.md as in the ZIP and b.md otherwise; Ideas doesn't. */
async function server({ bDiffers = true } = {}) {
  const uploads: Upload[] = [];
  const created: string[] = [];
  const workVersions = [
    { path: "/Work/a.md", version: await versionOf("A") },
    { path: "/Work/b.md", version: await versionOf(bDiffers ? "old B" : "B") },
  ];
  const fetch = fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [{ name: "Work", notes: 2, embeddings: "internal", pending: false, canWrite: true }]),
    "GET /api/embeddings": () => json(200, []),
    "GET /api/vaults/Work/versions": () => json(200, { full: true, cursor: "c", state: "s", damaged: 0, notes: workVersions, deleted: [] }),
    "POST /api/vaults": async (request) => {
      const { name } = (await request.json()) as { name: string };
      created.push(name);
      return json(201, { name, notes: 0, embeddings: "internal", pending: false, canWrite: true });
    },
    "POST /api/upload/*": async (request) => {
      const body = (await request.json()) as { files: Upload["files"]; onConflict: string };
      const vault = decodeURIComponent(new URL(request.url).pathname.split("/")[3]);
      uploads.push({ vault, ...body });
      const replace = body.onConflict === "replace";
      return json(200, { written: replace ? 0 : body.files.length, replaced: replace ? body.files.length : 0, skipped: [], conflicts: [] });
    },
  });
  return { fetch, uploads, created };
}

const exported = { "Work/a.md": "A", "Work/b.md": "B", "Work/.DS_Store": "ds", "Ideas/c.md": "C", "Ideas/d/e.md": "E" };

async function openAndPick(file: File, queryClient?: QueryClient) {
  renderApp("/settings/account/data", queryClient);
  const section = await screen.findByRole("group", { name: "Import vaults" });
  await userEvent.click(within(section).getByRole("button", { name: "Import vaults…" }));
  const dialog = await screen.findByRole("dialog", { name: "Import vaults" });
  await userEvent.upload(within(dialog).getByLabelText("Choose a ZIP"), file);
  return dialog;
}

describe("Import vaults… in Settings", () => {
  it("previews the vaults, asks once about the differing notes, and replaces them on Replace all", async () => {
    const { uploads, created } = await server();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const dialog = await openAndPick(zipFile(exported), queryClient);

    const work = await within(dialog).findByRole("checkbox", { name: /Work/ });
    expect(work).toBeChecked();
    expect(within(dialog).getByRole("checkbox", { name: /Ideas/ })).toBeChecked();
    expect(within(work.closest("li")!).getByText("2 notes · exists: merge or skip")).toBeInTheDocument();
    expect(within(dialog).getByText("2 notes")).toBeInTheDocument();
    expect(within(dialog).getByText("1 file skipped")).toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole("button", { name: "Import" }));

    const question = await within(dialog).findByText(/1 note in Work differs/);
    expect(question).toBeInTheDocument();
    expect(within(dialog).getByText(/the history keeps the old versions/)).toBeInTheDocument();
    expect(uploads).toEqual([]);
    expect(created).toEqual([]);

    await userEvent.click(within(dialog).getByRole("button", { name: "Replace all" }));

    expect(await within(dialog).findByText("2 vaults, 2 notes imported · 1 replaced")).toBeInTheDocument();
    expect(created).toEqual(["Ideas"]);
    expect(uploads).toEqual([
      { vault: "Work", files: [{ path: "b.md", content: "B" }], onConflict: "replace" },
      { vault: "Ideas", files: [{ path: "c.md", content: "C" }, { path: "d/e.md", content: "E" }], onConflict: "skip" },
    ]);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["vaults"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["tree"] });
  });

  it("Skip all keeps the existing notes and says so", async () => {
    const { uploads } = await server();
    const dialog = await openAndPick(zipFile(exported));
    await userEvent.click(await within(dialog).findByRole("button", { name: "Import" }));
    await userEvent.click(await within(dialog).findByRole("button", { name: "Skip all" }));

    expect(await within(dialog).findByText("2 vaults, 2 notes imported · 1 kept as it was")).toBeInTheDocument();
    expect(uploads.map((u) => u.vault)).toEqual(["Ideas"]);
  });

  it("an unticked vault isn't touched", async () => {
    const { uploads, fetch } = await server();
    const dialog = await openAndPick(zipFile(exported));
    await userEvent.click(await within(dialog).findByRole("checkbox", { name: /Work/ }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Import" }));

    expect(await within(dialog).findByText("1 vault, 2 notes imported · ✓ no conflicts")).toBeInTheDocument();
    expect(uploads.map((u) => u.vault)).toEqual(["Ideas"]);
    expect(fetch.mock.calls.map(([r]) => new URL(r.url).pathname)).not.toContain("/api/vaults/Work/versions");
  });

  it("a second import of the same export changes nothing and asks nothing", async () => {
    const { uploads } = await server({ bDiffers: false });
    const dialog = await openAndPick(zipFile({ "Work/a.md": "A", "Work/b.md": "B" }));
    await userEvent.click(await within(dialog).findByRole("button", { name: "Import" }));

    expect(await within(dialog).findByText("1 vault, 0 notes imported · ✓ no conflicts")).toBeInTheDocument();
    expect(within(dialog).getByText("2 notes were there already, as they are.")).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Replace all" })).not.toBeInTheDocument();
    expect(uploads).toEqual([]);
  });

  it("shows a progress bar while the batches run, and a vault that failed with the server's sentence", async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    fakeApi({
      "GET /api/session": () => json(200, { user, previousSignInAt: null }),
      "GET /api/vaults": () => json(200, []),
      "GET /api/embeddings": () => json(200, []),
      "POST /api/vaults": async (request) => {
        const { name } = (await request.json()) as { name: string };
        if (name === "Ideas") return json(400, { error: "A vault called Ideas can't be made here." });
        return json(201, { name, notes: 0, embeddings: "internal", pending: false, canWrite: true });
      },
      "POST /api/upload/*": async (request) => {
        const body = (await request.json()) as { files: unknown[] };
        await held;
        return json(200, { written: body.files.length, replaced: 0, skipped: [], conflicts: [] });
      },
    });
    const dialog = await openAndPick(zipFile(exported));
    await userEvent.click(await within(dialog).findByRole("button", { name: "Import" }));

    const bar = await within(dialog).findByRole("progressbar", { name: "Import progress" });
    expect(bar).toHaveAttribute("aria-valuemax", "4");
    expect(bar).toHaveAttribute("aria-valuenow", "0");
    release();

    expect(await within(dialog).findByText("1 vault, 2 notes imported · 1 vault failed")).toBeInTheDocument();
    expect(within(within(dialog).getByRole("list", { name: "Failed vaults" })).getByText("A vault called Ideas can't be made here.")).toBeInTheDocument();
  });

  it("import keeps attachments from a ZIP: compared by version, sent one PUT each", async () => {
    const puts: { path: string; version: string | null; body: string }[] = [];
    let versionsUrl = "";
    fakeApi({
      "GET /api/session": () => json(200, { user, previousSignInAt: null }),
      "GET /api/vaults": () => json(200, [{ name: "Work", notes: 2, embeddings: "internal", pending: false, canWrite: true }]),
      "GET /api/embeddings": () => json(200, []),
      "GET /api/vaults/Work/versions": async (request) => {
        versionsUrl = request.url;
        const notes = [
          { path: "/Work/a.md", version: await versionOf("A"), kind: "note" },
          { path: "/Work/shot.png", version: "old-shot", kind: "image" },
        ];
        return json(200, { full: true, cursor: "c", state: "s", damaged: 0, notes, deleted: [], attachments: true });
      },
      "PUT /api/files/*": async (request) => {
        const url = new URL(request.url);
        const path = decodeURIComponent(url.pathname.slice("/api/files/Work/".length));
        const version = url.searchParams.get("version");
        puts.push({ path, version, body: await request.text() });
        const state = { path: `/Work/${path}`, mediaType: "image/png", size: 3, width: 1, height: 1, version: "new", writtenAt: "2026-10-28T09:00:00Z", writtenBy: "ada" };
        return json(version ? 200 : 201, state);
      },
    });
    const dialog = await openAndPick(zipFile({ "Work/a.md": "A", "Work/shot.png": "\u0089PNG new", "Work/img/scan.pdf": "%PDF-1.7" }));

    const work = await within(dialog).findByRole("checkbox", { name: /Work/ });
    expect(within(work.closest("li")!).getByText("1 note, 2 files · exists: merge or skip")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Import" }));
    expect(await within(dialog).findByText("1 file in Work differs from the ZIP.")).toBeInTheDocument();
    expect(new URL(versionsUrl).searchParams.get("attachments")).toBe("1");
    await userEvent.click(within(dialog).getByRole("button", { name: "Replace all" }));

    expect(await within(dialog).findByText("1 vault, 0 notes and 1 file imported · 1 replaced")).toBeInTheDocument();
    expect(within(dialog).getByText("1 note or file was there already, as it is.")).toBeInTheDocument();
    expect(puts).toEqual([
      { path: "img/scan.pdf", version: null, body: "%PDF-1.7" },
      { path: "shot.png", version: "old-shot", body: "\u0089PNG new" },
    ]);
  });

  it("a file that isn't a ZIP is refused before anything else", async () => {
    await server();
    const dialog = await openAndPick(new File(["hello"], "notes.zip"));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("This file isn't a ZIP");
  });

  describe("names, rights and failures", () => {
    /** The user's vaults and their version lists (paths below the vault); uploads write everything. */
    function serverWith(vaults: { name: string; canWrite?: boolean; pending?: boolean; versions?: Record<string, string> }[], { versionsFail = false } = {}) {
      const uploads: Upload[] = [];
      const fetch = fakeApi({
        "GET /api/session": () => json(200, { user, previousSignInAt: null }),
        "GET /api/vaults": () =>
          json(
            200,
            vaults.map((v) => ({ name: v.name, notes: 1, embeddings: "internal", pending: v.pending ?? false, canWrite: v.canWrite ?? true })),
          ),
        "GET /api/embeddings": () => json(200, []),
        "GET /api/vaults/*": (request) => {
          if (versionsFail) return new Response(JSON.stringify({ error: "Work is being re-encrypted; try again in a moment." }), { status: 503, headers: { "Content-Type": "application/json", "X-Kumbu-Version": "1.0.0" } });
          const name = decodeURIComponent(new URL(request.url).pathname.split("/")[3]);
          const notes = Object.entries(vaults.find((v) => v.name === name)?.versions ?? {}).map(([path, version]) => ({ path: `/${name}/${path}`, version }));
          return json(200, { full: true, cursor: "c", state: "s", damaged: 0, notes, deleted: [] });
        },
        "POST /api/upload/*": async (request) => {
          const body = (await request.json()) as { files: Upload["files"]; onConflict: string };
          uploads.push({ vault: decodeURIComponent(new URL(request.url).pathname.split("/")[3]), ...body });
          const replace = body.onConflict === "replace";
          return json(200, { written: replace ? 0 : body.files.length, replaced: replace ? body.files.length : 0, skipped: [], conflicts: [] });
        },
      });
      return { fetch, uploads };
    }

    it("a folder `work` merges into the vault `Work`", async () => {
      const { uploads } = serverWith([{ name: "Work", versions: {} }]);
      const dialog = await openAndPick(zipFile({ "work/a.md": "A" }));
      const row = (await within(dialog).findByRole("checkbox", { name: /work/ })).closest("li")!;
      expect(within(row).getByText("1 note · exists: merge or skip")).toBeInTheDocument();
      await userEvent.click(within(dialog).getByRole("button", { name: "Import" }));
      expect(await within(dialog).findByText("1 vault, 1 note imported · ✓ no conflicts")).toBeInTheDocument();
      expect(uploads.map((u) => u.vault)).toEqual(["Work"]);
    });

    it("a ZIP made on macOS (NFD names) is compared with the stored NFC paths", async () => {
      const { uploads } = serverWith([{ name: "Work", versions: { "B\u00fccher.md": await versionOf("old") } }]);
      const dialog = await openAndPick(zipFile({ "Work/Bu\u0308cher.md": "new" }));
      await userEvent.click(await within(dialog).findByRole("button", { name: "Import" }));
      expect(await within(dialog).findByText("1 note in Work differs from the ZIP.")).toBeInTheDocument();
      await userEvent.click(within(dialog).getByRole("button", { name: "Replace all" }));
      expect(await within(dialog).findByText("1 vault, 0 notes imported · 1 replaced")).toBeInTheDocument();
      expect(uploads).toEqual([{ vault: "Work", files: [{ path: "B\u00fccher.md", content: "new" }], onConflict: "replace" }]);
    });

    it("two existing vaults with differing notes are asked about one after the other", async () => {
      const { uploads } = serverWith([
        { name: "Work", versions: { "a.md": "old" } },
        { name: "Ideas", versions: { "b.md": "old" } },
      ]);
      const dialog = await openAndPick(zipFile({ "Work/a.md": "A", "Ideas/b.md": "B" }));
      await userEvent.click(await within(dialog).findByRole("button", { name: "Import" }));
      expect(await within(dialog).findByText("1 note in Work differs from the ZIP.")).toBeInTheDocument();
      await userEvent.click(within(dialog).getByRole("button", { name: "Skip all" }));
      expect(await within(dialog).findByText("1 note in Ideas differs from the ZIP.")).toBeInTheDocument();
      expect(uploads).toEqual([]);
      await userEvent.click(within(dialog).getByRole("button", { name: "Replace all" }));
      expect(await within(dialog).findByText("2 vaults, 0 notes imported · 1 replaced · 1 kept as it was")).toBeInTheDocument();
      expect(uploads.map((u) => [u.vault, u.onConflict])).toEqual([["Ideas", "replace"]]);
    });

    it("the question can be cancelled, with nothing written; Skip all has the focus", async () => {
      const { uploads } = serverWith([{ name: "Work", versions: { "a.md": "old" } }]);
      const dialog = await openAndPick(zipFile({ "Work/a.md": "A" }));
      await userEvent.click(await within(dialog).findByRole("button", { name: "Import" }));
      await within(dialog).findByText("1 note in Work differs from the ZIP.");
      expect(within(dialog).getByRole("button", { name: "Skip all" })).toHaveFocus();
      await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      expect(screen.queryByRole("dialog", { name: "Import vaults" })).not.toBeInTheDocument();
      expect(uploads).toEqual([]);
    });

    it("a vault you can only read, or that is being re-encrypted, can't be ticked", async () => {
      serverWith([
        { name: "Shared", canWrite: false },
        { name: "Busy", pending: true },
      ]);
      const dialog = await openAndPick(zipFile({ "Shared/a.md": "A", "Busy/b.md": "B", "Mine/c.md": "C" }));
      const shared = await within(dialog).findByRole("checkbox", { name: /Shared/ });
      expect(shared).toBeDisabled();
      expect(shared).not.toBeChecked();
      expect(within(shared.closest("li")!).getByText("Read only")).toBeInTheDocument();
      const busy = within(dialog).getByRole("checkbox", { name: /Busy/ });
      expect(busy).toBeDisabled();
      expect(within(busy.closest("li")!).getByText("Being re-encrypted")).toBeInTheDocument();
      expect(within(dialog).getByRole("checkbox", { name: /Mine/ })).toBeChecked();
    });

    it("a version list that can't be read leads back to the preview with the server's sentence", async () => {
      const { uploads } = serverWith([{ name: "Work" }], { versionsFail: true });
      const dialog = await openAndPick(zipFile({ "Work/a.md": "A" }));
      await userEvent.click(await within(dialog).findByRole("button", { name: "Import" }));
      expect(await within(dialog).findByText("Work is being re-encrypted; try again in a moment.")).toBeInTheDocument();
      expect(within(dialog).getByRole("checkbox", { name: /Work/ })).toBeInTheDocument();
      expect(uploads).toEqual([]);
    });

    it("can't import while the list of your vaults failed to load", async () => {
      fakeApi({
        "GET /api/session": () => json(200, { user, previousSignInAt: null }),
        "GET /api/vaults": () => json(500, {}),
        "GET /api/embeddings": () => json(200, []),
      });
      const dialog = await openAndPick(zipFile({ "Work/a.md": "A" }));
      await within(dialog).findByRole("checkbox", { name: /Work/ });
      expect(await within(dialog).findByText("Something went wrong on the server. Try again in a moment.")).toBeInTheDocument();
      expect(within(dialog).getByRole("button", { name: "Import" })).toBeDisabled();
    });
  });

  describe("Start from the example: Campy Data Science", () => {
    const example = zipSync({ "Campy Data Science/Welcome.md": strToU8("# Campy"), "Campy Data Science/Data/co2.csv": strToU8("year,mean\n") });

    function exampleServer(example: () => Response) {
      const uploads: Upload[] = [];
      const created: string[] = [];
      const files: string[] = [];
      fakeApi({
        "GET /api/session": () => json(200, { user, previousSignInAt: null }),
        "GET /api/vaults": () => json(200, []),
        "GET /api/embeddings": () => json(200, []),
        "GET /examples/campy-data-science.zip": example,
        "POST /api/vaults": async (request) => {
          const { name } = (await request.json()) as { name: string };
          created.push(name);
          return json(201, { name, notes: 0, embeddings: "internal", pending: false, canWrite: true });
        },
        "POST /api/upload/*": async (request) => {
          const body = (await request.json()) as { files: Upload["files"]; onConflict: string };
          uploads.push({ vault: decodeURIComponent(new URL(request.url).pathname.split("/")[3]), ...body });
          return json(200, { written: body.files.length, replaced: 0, skipped: [], conflicts: [] });
        },
        "PUT /api/files/*": (request) => {
          files.push(decodeURIComponent(new URL(request.url).pathname));
          return json(201, { version: "v1" });
        },
      });
      return { uploads, created, files };
    }

    async function openExample() {
      // Vaults › New vault…, the "Campy Data Science" choice (UX package spec §11.9).
      renderApp("/settings/vaults");
      const settings = await screen.findByRole("dialog", { name: "Settings" });
      await userEvent.click(await within(settings).findByRole("button", { name: "New vault…" }));
      const choose = within(screen.getByRole("dialog", { name: "New vault" }));
      await userEvent.click(choose.getByRole("radio", { name: "Campy Data Science" }));
      await userEvent.click(choose.getByRole("button", { name: "Start from the example: Campy Data Science" }));
      return screen.findByRole("dialog", { name: "Add example vault" });
    }

    it("loads the ZIP the app ships and imports it as any ZIP", async () => {
      const { uploads, created, files } = exampleServer(() => new Response(example, { status: 200, headers: { "Content-Type": "application/zip" } }));
      const dialog = await openExample();
      const vault = await within(dialog).findByRole("checkbox", { name: /Campy Data Science/ });
      expect(vault).toBeChecked();
      expect(within(dialog).queryByLabelText("Choose a ZIP")).not.toBeInTheDocument();
      await userEvent.click(within(dialog).getByRole("button", { name: "Import" }));
      expect(await within(dialog).findByText(/1 vault, 1 note/)).toBeInTheDocument();
      expect(created).toEqual(["Campy Data Science"]);
      expect(uploads.map((u) => u.vault)).toEqual(["Campy Data Science"]);
      expect(files).toEqual(["/api/files/Campy Data Science/Data/co2.csv"]);
    });

    it("says so when the ZIP can't be loaded, and imports nothing", async () => {
      const { uploads, created } = exampleServer(() => new Response(null, { status: 404 }));
      const dialog = await openExample();
      expect(await within(dialog).findByText("The example vault couldn't be loaded. Try again when you're online.")).toBeInTheDocument();
      expect(within(dialog).getByRole("button", { name: "Close" })).toBeInTheDocument();
      expect(created).toEqual([]);
      expect(uploads).toEqual([]);
    });
  });
});
