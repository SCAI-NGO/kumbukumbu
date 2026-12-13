// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeApi, json } from "../test/app";
import FolderPicker from "./FolderPicker";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const MB = 1024 ** 2;
const GB = 1024 ** 3;
const folder = (path: string, folderSize: number | null, hasChildren = true) => ({
  name: path.slice(path.lastIndexOf("/") + 1),
  path,
  folder: true,
  size: null,
  folderSize,
  hasChildren,
  picked: false,
});
const file = (path: string) => ({ name: path.slice(path.lastIndexOf("/") + 1), path, folder: false, size: 12, folderSize: null, hasChildren: false, picked: false });

const listings: Record<string, unknown[]> = {
  "/": [folder("/Documents", 2 * GB), folder("/Photos", 214 * GB), file("/readme.md")],
  "/Documents": [folder("/Documents/Notes", 48 * MB, false), folder("/Documents/Papers", 1.5 * GB, false)],
};
const counts: Record<string, { files: number; indexable: number; capped: boolean; bytes?: number }> = {
  "/Documents": { files: 1018, indexable: 1018, capped: false },
  "/Documents/Notes": { files: 612, indexable: 612, capped: false },
  "/Documents/Papers": { files: 406, indexable: 406, capped: false },
  "/Photos": { files: 10000, indexable: 0, capped: true },
};

function setup(props: Partial<Parameters<typeof FolderPicker>[0]> = {}) {
  const fetch = fakeApi({
    "GET /api/drives/browse": (r) => json(200, listings[new URL(r.url).searchParams.get("folder") ?? "/"] ?? []),
    "GET /api/drives/count": (r) => json(200, counts[new URL(r.url).searchParams.get("folder")!]),
  });
  const onFinish = vi.fn(async () => {});
  const onCancel = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <FolderPicker target={{ connection: "c1" }} host="cloud.example.org" name="cloud.example.org" onFinish={onFinish} onCancel={onCancel} {...props} />
    </QueryClientProvider>,
  );
  return { fetch, onFinish, onCancel };
}

const box = (name: string) => screen.findByRole("checkbox", { name });
const row = (name: string) => screen.getByRole("checkbox", { name }).closest("li")!;

describe("FolderPicker", () => {
  it("Picker_starts_with_nothing_ticked_and_add_disabled", async () => {
    setup();
    expect(await box("Documents")).toHaveAttribute("aria-checked", "false");
    expect(await box("Photos")).toHaveAttribute("aria-checked", "false");
    // Files can't be picked alone: folders only.
    expect(screen.queryByText("readme.md")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add drive" })).toBeDisabled();
    expect(screen.getByText("Nothing picked yet.")).toBeInTheDocument();
  });

  it("Ticking_a_folder_ticks_its_subfolders_and_unticking_one_makes_the_parent_partial", async () => {
    const { onFinish } = setup();
    await userEvent.click(await screen.findByRole("button", { name: "Expand Documents" }));
    await box("Notes");
    await userEvent.click(await box("Documents"));
    for (const name of ["Documents", "Notes", "Papers"]) expect(await box(name)).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("button", { name: "Add drive" })).toBeEnabled();

    await userEvent.click(await box("Notes"));
    expect(await box("Documents")).toHaveAttribute("aria-checked", "mixed");
    expect(await box("Notes")).toHaveAttribute("aria-checked", "false");
    expect(await box("Papers")).toHaveAttribute("aria-checked", "true");

    await userEvent.click(screen.getByRole("button", { name: "Add drive" }));
    expect(onFinish).toHaveBeenCalledWith(["/Documents/Papers"], "cloud.example.org");

    // Ticking the partial parent takes it whole again.
    await userEvent.click(await box("Documents"));
    expect(await box("Notes")).toHaveAttribute("aria-checked", "true");
  });

  it("Counts_fill_in_and_show_10000_plus", async () => {
    setup();
    await box("Photos");
    await vi.waitFor(() => expect(row("Photos")).toHaveTextContent("10,000+"));
    expect(row("Photos")).toHaveTextContent("Nothing to index");
    await vi.waitFor(() => expect(row("Documents")).toHaveTextContent("1,018"));
  });

  it("Folders_over_20_GB_show_their_size_as_a_warning", async () => {
    setup();
    await box("Photos");
    expect(within(row("Photos")).getByText("214 GB")).toHaveClass("text-warning");
    expect(within(row("Documents")).getByText("2 GB")).not.toHaveClass("text-warning");
  });

  it("Summary_shows_size_files_and_the_index_estimate", async () => {
    setup();
    await userEvent.click(await screen.findByRole("button", { name: "Expand Documents" }));
    await userEvent.click(await box("Notes"));
    // 612 files at about 30 KB each.
    expect(
      await screen.findByText("Folders picked: 1, 48 MB on the server. 612 files to index, about 17.5 MB of sealed embeddings, counted against your storage."),
    ).toBeInTheDocument();
  });

  it("walks at most two folders at once, the others queued, and stops the walks when it closes", async () => {
    const waiting: { request: Request; answer(): void }[] = [];
    const names = ["A", "B", "C", "D", "E"];
    fakeApi({
      "GET /api/drives/browse": () => json(200, names.map((n) => folder(`/${n}`, MB, false))),
      "GET /api/drives/count": (request) =>
        new Promise((resolve) => waiting.push({ request, answer: () => resolve(json(200, { files: 1, indexable: 1, capped: false, bytes: 1 })) })),
    });
    const { unmount } = render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <FolderPicker target={{ connection: "c1" }} host="cloud.example.org" name="x" onFinish={async () => {}} onCancel={() => {}} />
      </QueryClientProvider>,
    );
    await box("E");
    await vi.waitFor(() => expect(waiting).toHaveLength(2));
    await new Promise((r) => setTimeout(r, 20));
    expect(waiting).toHaveLength(2);
    waiting[0].answer();
    await vi.waitFor(() => expect(waiting).toHaveLength(3));
    unmount();
    // The walks under way end; the two still queued are given up, not started. (jsdom's Request doesn't follow the
    // signal it is given, so the walks under way can't show their abort here.)
    waiting[1].answer();
    waiting[2].answer();
    await new Promise((r) => setTimeout(r, 20));
    expect(waiting).toHaveLength(3);
  });

  it("shows the walk's sum where the server tells no folder size", async () => {
    fakeApi({
      "GET /api/drives/browse": () => json(200, [folder("/Notes", null, false)]),
      "GET /api/drives/count": () => json(200, { files: 3, indexable: 3, capped: false, bytes: 3 * MB }),
    });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <FolderPicker target={{ connection: "c1" }} host="cloud.example.org" name="x" onFinish={async () => {}} onCancel={() => {}} />
      </QueryClientProvider>,
    );
    await box("Notes");
    expect(within(row("Notes")).getByText("–")).toBeInTheDocument();
    await vi.waitFor(() => expect(within(row("Notes")).getByText("3 MB")).toBeInTheDocument());
    await userEvent.click(await box("Notes"));
    expect(await screen.findByText(/^Folders picked: 1, 3 MB on the server\./)).toBeInTheDocument();
  });

  it("starts from the current picks when changing a drive's folders, their way opened", async () => {
    const { fetch, onFinish } = setup({ target: { vault: "Cloud" }, picks: ["/Documents/Notes"], name: undefined });
    expect(await box("Notes")).toHaveAttribute("aria-checked", "true");
    expect(await box("Documents")).toHaveAttribute("aria-checked", "mixed");
    expect(screen.queryByLabelText("Name of the drive")).not.toBeInTheDocument();
    expect(new URL((fetch.mock.calls[0][0] as Request).url).searchParams.get("vault")).toBe("Cloud");
    await userEvent.click(await box("Papers"));
    await userEvent.click(screen.getByRole("button", { name: "Save folders" }));
    expect(onFinish).toHaveBeenCalledWith(["/Documents/Notes", "/Documents/Papers"], "");
  });
});
