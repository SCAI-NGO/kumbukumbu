// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useDiscreet } from "../discreet/state";
import { useEditor } from "../state/editor";
import { fakeApi, json } from "../test/app";
import VaultSwitcher from "./VaultSwitcher";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useEditor.getState().reset();
  useDiscreet.getState().reset();
});

const own = (name: string) => ({ name, notes: 1, embeddings: "internal", pending: false, canWrite: true, level: "owner", shared: false });
const shared = (name: string, owner: string, ownerUsername: string) => ({
  ...own(name),
  level: "write",
  owner,
  ownerUsername,
  shared: true,
  membership: `m-${name}`,
});
const longName = "Gartenarbeit im Frühjahr, im Sommer, im Herbst und im Winter, mit allen Beeten und Bäumen";

/** With the vaults read already, as in the drawer, which has read them for its tree by then. `drives`: whether her admin
 * allows drives; left out, the server isn't asked (the request fails), as in the tests before drives. */
function renderSwitcher(
  vaults: unknown[] = [own("Work"), own("Gartenarbeit"), shared("garten", '"Alice"', "alice"), shared("Beete", '"Alice"', "alice"), shared("Rezepte", '"Carol"', "carol")],
  drives?: boolean,
) {
  fakeApi({ "GET /api/vaults": () => json(200, vaults), ...(drives === undefined ? {} : { "GET /api/account/drives": () => json(200, { allowed: drives }) }) });
  const onNewVault = vi.fn();
  const onRename = vi.fn();
  const onMoreVaults = vi.fn();
  const router = createMemoryRouter([{ path: "*", element: <VaultSwitcher onNewVault={onNewVault} onRename={onRename} onMoreVaults={onMoreVaults} /> }], { initialEntries: ["/notes/Work/a.md"] });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  queryClient.setQueryData(["vaults"], vaults);
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { router, onNewVault, onRename, onMoreVaults };
}

const popout = () => screen.getByRole("dialog", { name: "Vaults" });
const labels = (list: HTMLElement) => within(list).getAllByRole("button").map((b) => b.textContent);

describe("VaultSwitcher", () => {
  it("the switcher is a button with the current vault's name", async () => {
    useEditor.setState({ activeVault: "Work" });
    renderSwitcher();
    const button = await screen.findByRole("button", { name: "Switch vault: Work" });
    expect(button).toHaveTextContent("Work");
    expect(button).toHaveAttribute("aria-haspopup", "dialog");
    expect(button).toHaveAttribute("aria-expanded", "false");
    // No row of chips any more: the other vaults are in the popout only.
    expect(screen.queryByRole("group", { name: "Switch vault" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Gartenarbeit" })).not.toBeInTheDocument();
  });

  it("is the drawer's title: a heading with the vault's name, and the owner of a shared one above it", async () => {
    useEditor.setState({ activeVault: "garten" });
    fakeApi({ "GET /api/vaults": () => json(200, []) });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <RouterProvider router={createMemoryRouter([{ path: "*", element: <VaultSwitcher sharedBy='"Alice" (alice)' onNewVault={vi.fn()} onMoreVaults={vi.fn()} /> }])} />
      </QueryClientProvider>,
    );
    const heading = screen.getByRole("heading", { level: 2, name: "garten" });
    const button = within(heading).getByRole("button", { name: "Switch vault: garten" });
    expect(button).toHaveTextContent('Shared by "Alice" (alice)garten');
    expect(button).toHaveAccessibleDescription('Shared by "Alice" (alice)');
  });

  it("its popout lists your vaults, then those shared with you by owner, and New vault", async () => {
    useEditor.setState({ activeVault: "Work" });
    const { onNewVault } = renderSwitcher();
    const button = await screen.findByRole("button", { name: "Switch vault: Work" });
    await userEvent.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    const dialog = popout();
    expect(labels(within(dialog).getByRole("list", { name: "Your vaults" }))).toEqual(["Work", "Gartenarbeit"]);
    expect(within(dialog).getByRole("heading", { name: "Shared with me" })).toBeInTheDocument();
    expect(labels(within(dialog).getByRole("list", { name: 'Shared by "Alice" (alice)' }))).toEqual(["garten", "Beete"]);
    expect(labels(within(dialog).getByRole("list", { name: 'Shared by "Carol" (carol)' }))).toEqual(["Rezepte"]);
    // Her own first, then each owner's, then the ways to a new vault and to all of them, and More vaults… last.
    expect(labels(dialog)).toEqual(["Work", "Gartenarbeit", "garten", "Beete", "Rezepte", "New vault", "All vaults", "More vaults…"]);
    // The current one is marked, and has the focus.
    const current = within(dialog).getByRole("button", { name: "Work" });
    expect(current).toHaveAttribute("aria-current", "true");
    expect(current).toHaveFocus();
    expect(within(dialog).getByRole("button", { name: "Gartenarbeit" })).not.toHaveAttribute("aria-current");

    await userEvent.click(within(dialog).getByRole("button", { name: "New vault" }));
    expect(onNewVault).toHaveBeenCalled();
    expect(screen.queryByRole("dialog", { name: "Vaults" })).not.toBeInTheDocument();
  });

  it("groups a Wikipedia vault under Sources, between hers and those shared with her, and marks each kind on the right", async () => {
    useEditor.setState({ activeVault: "Work" });
    renderSwitcher([{ ...own("Work"), shared: true }, own("Diary"), { ...own("Wikipedia"), kind: "wikipedia" }, shared("garten", '"Alice"', "alice")]);
    await userEvent.click(await screen.findByRole("button", { name: "Switch vault: Work" }));
    const dialog = popout();
    expect(labels(within(dialog).getByRole("list", { name: "Your vaults" }))).toEqual(["Work", "Diary"]);
    expect(labels(within(dialog).getByRole("list", { name: "Sources" }))).toEqual(["WikipediaW"]);
    expect(labels(dialog).slice(0, 4)).toEqual(["Work", "Diary", "WikipediaW", "garten"]);
    // Her own carry no mark; the others say their kind in shape, colour and words (vault kinds design, ADR 0174).
    expect(within(dialog).getByRole("button", { name: "Diary" })).not.toHaveAccessibleDescription();
    expect(within(dialog).getByRole("button", { name: "Work" })).toHaveAccessibleDescription("Shared by you");
    expect(within(dialog).getByRole("button", { name: "garten" })).toHaveAccessibleDescription("Shared with you");
    const wikipedia = within(dialog).getByRole("button", { name: "Wikipedia" });
    expect(wikipedia).toHaveAccessibleDescription("From Wikipedia");
    expect(wikipedia.querySelector("[data-vault-kind]")).toHaveClass("text-kind-source");
  });

  it("Drives_group_sits_between_yours_and_sources_and_shows_the_preview_pill", async () => {
    useEditor.setState({ activeVault: "Work" });
    renderSwitcher([own("Work"), { ...own("Wikipedia"), kind: "wikipedia" }, { ...own("Cloud"), kind: "webdav", canWrite: false }], true);
    await userEvent.click(await screen.findByRole("button", { name: "Switch vault: Work" }));
    const dialog = popout();
    expect(within(dialog).getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Your vaults", "Drives", "Sources"]);
    expect(labels(within(dialog).getByRole("list", { name: "Drives" }))).toEqual(["Cloudpreview"]);
    const cloud = within(dialog).getByRole("button", { name: "Cloud" });
    expect(cloud).toHaveAccessibleDescription("A drive, read live from its server (preview)");
    expect(cloud.querySelector("[data-vault-kind]")).toHaveClass("text-kind-drive");
    expect(labels(dialog).slice(0, 4)).toEqual(["Work", "Cloudpreview", "Add a drive (WebDAV)", "WikipediaW"]);
  });

  it("Add_is_hidden_when_the_admin_hasnt_allowed_drives", async () => {
    useEditor.setState({ activeVault: "Work" });
    renderSwitcher([own("Work"), { ...own("Cloud"), kind: "webdav", canWrite: false }], false);
    await userEvent.click(await screen.findByRole("button", { name: "Switch vault: Work" }));
    // Her drive stays in its group; adding one isn't offered.
    await vi.waitFor(() => expect(labels(within(popout()).getByRole("list", { name: "Drives" }))).toEqual(["Cloudpreview"]));
    await new Promise((r) => setTimeout(r, 20));
    expect(within(popout()).queryByRole("button", { name: "Add a drive (WebDAV)" })).not.toBeInTheDocument();
  });

  it("offers a drive where allowed, even before she has one, with what a drive is", async () => {
    useEditor.setState({ activeVault: "Work" });
    renderSwitcher([own("Work")], true);
    await userEvent.click(await screen.findByRole("button", { name: "Switch vault: Work" }));
    const add = await within(popout()).findByRole("button", { name: "Add a drive (WebDAV)" });
    expect(within(popout()).getByText(/A drive shows the files of a WebDAV server, such as Nextcloud, beside your vaults/)).toBeInTheDocument();
    await userEvent.click(add);
    expect(await screen.findByRole("dialog", { name: "Add a drive" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Vaults" })).not.toBeInTheDocument();
  });

  it("the switcher's title shows the current vault's kind and a line in its colour; her own vault has neither", async () => {
    useEditor.setState({ activeVault: "garten" });
    renderSwitcher([own("Work"), shared("garten", '"Alice"', "alice")]);
    await screen.findByRole("button", { name: "Switch vault: garten" });
    expect(screen.getByTestId("vault-kind-line")).toHaveClass("bg-kind-shared");
    cleanup();
    useEditor.setState({ activeVault: "Work" });
    renderSwitcher([own("Work")]);
    await screen.findByRole("button", { name: "Switch vault: Work" });
    expect(screen.queryByTestId("vault-kind-line")).not.toBeInTheDocument();
  });

  it("choosing one switches and closes", async () => {
    useEditor.setState({ activeVault: "Work" });
    renderSwitcher();
    await userEvent.click(await screen.findByRole("button", { name: "Switch vault: Work" }));
    await userEvent.click(within(popout()).getByRole("button", { name: "Beete" }));
    expect(useEditor.getState().activeVault).toBe("Beete");
    expect(screen.queryByRole("dialog", { name: "Vaults" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Switch vault: Beete" })).toHaveFocus();
  });

  it("Escape closes and returns the focus", async () => {
    useEditor.setState({ activeVault: "Work" });
    renderSwitcher();
    const button = await screen.findByRole("button", { name: "Switch vault: Work" });
    await userEvent.click(button);
    await userEvent.tab();
    expect(popout()).toContainElement(document.activeElement as HTMLElement);
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Vaults" })).not.toBeInTheDocument();
    expect(button).toHaveFocus();
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(useEditor.getState().activeVault).toBe("Work");

    // A tap beside it closes it too.
    await userEvent.click(button);
    await userEvent.click(screen.getByTestId("vault-popout-scrim"));
    expect(screen.queryByRole("dialog", { name: "Vaults" })).not.toBeInTheDocument();
    expect(button).toHaveFocus();
  });

  it("only the vaults scroll: the actions stay below the list, in sight", async () => {
    useEditor.setState({ activeVault: "Work" });
    renderSwitcher();
    await userEvent.click(await screen.findByRole("button", { name: "Switch vault: Work" }));
    const list = within(popout()).getByTestId("vault-popout-list");
    expect(list).toHaveClass("overflow-y-auto", "min-h-0");
    expect(popout()).not.toHaveClass("overflow-y-auto");
    expect(within(list).getByRole("button", { name: "Gartenarbeit" })).toBeInTheDocument();
    for (const name of ["New vault", "All vaults", "More vaults…"]) {
      const action = within(popout()).getByRole("button", { name });
      expect(list).not.toContainElement(action);
    }
  });

  it("a long name doesn't overflow a narrow sidebar", async () => {
    useEditor.setState({ activeVault: longName });
    renderSwitcher([own(longName), own("Work")]);
    const button = await screen.findByRole("button", { name: `Switch vault: ${longName}` });
    // The button takes the row's width and no more; its label is cut off with an ellipsis.
    expect(button).toHaveClass("w-full", "min-w-0");
    expect(within(button).getByText(longName)).toHaveClass("truncate");
    await userEvent.click(button);
    const entry = within(popout()).getByRole("button", { name: longName });
    expect(entry).toHaveClass("w-full");
    expect(within(entry).getByText(longName)).toHaveClass("truncate");
  });

  it("All vaults leads to the overview, and closes the drawer", async () => {
    useEditor.setState({ activeVault: "Work", overlay: "tree" });
    const { router } = renderSwitcher();
    await userEvent.click(await screen.findByRole("button", { name: "Switch vault: Work" }));
    await userEvent.click(within(popout()).getByRole("button", { name: "All vaults" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
    expect(router.state.location.state).toEqual({ overview: true });
    expect(useEditor.getState().overlay).toBe("none");
  });

  it("puts her favourite vaults first, in a group of their own, and not again below", async () => {
    useEditor.setState({ activeVault: "Work" });
    fakeApi({
      "GET /api/vaults": () => json(200, [own("Work"), own("Gartenarbeit"), shared("garten", '"Alice"', "alice")]),
      "GET /api/account/favourites": () =>
        json(200, { favourites: [{ kind: "vault", vault: "garten", added: "2026-12-01T10:00:00Z" }, { kind: "vault", vault: "Work", added: "2026-12-02T10:00:00Z" }], version: "v1" }),
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={createMemoryRouter([{ path: "*", element: <VaultSwitcher onNewVault={vi.fn()} onMoreVaults={vi.fn()} /> }])} />
      </QueryClientProvider>,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Switch vault: Work" }));
    const dialog = popout();
    await waitFor(() => expect(labels(within(dialog).getByRole("list", { name: "Favourites" }))).toEqual(["garten", "Work"]));
    expect(labels(within(dialog).getByRole("list", { name: "Your vaults" }))).toEqual(["Gartenarbeit"]);
    expect(within(dialog).queryByRole("heading", { name: "Shared with me" })).toBeNull();
  });

  it("shows her icon before a vault's name, in the title and the popout, and nothing before one without", async () => {
    useEditor.setState({ activeVault: "Work" });
    fakeApi({
      "GET /api/vaults": () => json(200, [own("Work"), own("Gartenarbeit")]),
      "GET /api/account/vault-icons": () => json(200, { icons: { Work: "💼" } }),
    });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <RouterProvider router={createMemoryRouter([{ path: "*", element: <VaultSwitcher onNewVault={vi.fn()} onMoreVaults={vi.fn()} /> }])} />
      </QueryClientProvider>,
    );
    const button = await screen.findByRole("button", { name: "Switch vault: Work" });
    await waitFor(() => expect(button).toHaveTextContent("💼Work"));
    // The heading's name is the vault's alone.
    expect(screen.getByRole("heading", { level: 2, name: "Work" })).toBeInTheDocument();
    await userEvent.click(button);
    expect(labels(within(popout()).getByRole("list", { name: "Your vaults" }))).toEqual(["💼Work", "Gartenarbeit"]);
  });

  it("has All vaults beside it too, one tap to the overview", async () => {
    useEditor.setState({ activeVault: "Work", overlay: "tree" });
    const { router } = renderSwitcher();
    await userEvent.click(await screen.findByRole("button", { name: "All vaults" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
    expect(router.state.location.state).toEqual({ overview: true });
    expect(useEditor.getState().overlay).toBe("none");
  });

  it("offers her own name for the current vault only when it is shared with her", async () => {
    useEditor.setState({ activeVault: "Work" });
    const { onRename } = renderSwitcher();
    await userEvent.click(await screen.findByRole("button", { name: "Switch vault: Work" }));
    expect(within(popout()).queryByRole("button", { name: "Your name for this vault…" })).not.toBeInTheDocument();
    await userEvent.click(within(popout()).getByRole("button", { name: "garten" }));

    await userEvent.click(screen.getByRole("button", { name: "Switch vault: garten" }));
    await userEvent.click(within(popout()).getByRole("button", { name: "Your name for this vault…" }));
    expect(onRename).toHaveBeenCalled();
    expect(screen.queryByRole("dialog", { name: "Vaults" })).not.toBeInTheDocument();
  });

  it("ends with More vaults…, always, whatever there is to show", async () => {
    // With vaults, without any, and while discreet ones are shown: the entry is there, last, and the same.
    const cases: [unknown[], boolean][] = [
      [[own("Work"), own("Gartenarbeit")], false],
      [[], false],
      [[own("Work"), { ...own("Tagebuch"), discreet: true }], true],
    ];
    for (const [vaults, shown] of cases) {
      useEditor.setState({ activeVault: (vaults[0] as { name: string } | undefined)?.name ?? null });
      useDiscreet.setState({ revealed: shown, until: null, names: new Set(shown ? ["Tagebuch"] : []) });
      const { onMoreVaults } = renderSwitcher(vaults);
      await userEvent.click(await screen.findByRole("button", { name: /^Switch vault/ }));
      expect(labels(popout()).at(-1)).toBe("More vaults…");
      await userEvent.click(within(popout()).getByRole("button", { name: "More vaults…" }));
      expect(onMoreVaults).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("dialog", { name: "Vaults" })).not.toBeInTheDocument();
      cleanup();
    }
  });
});

describe("VaultSwitcher and the home note", () => {
  const home = JSON.stringify({ version: 5, homepages: { "Main Homepage": { value: "Dash/Start.md", kind: "File" } } });
  const tree = (vault: string, notes: string[]) => ({ root: { path: `/${vault}`, name: vault, folders: [], notes: notes.map((path) => ({ path, title: path })) } });

  function withHomes(files: Record<string, string>) {
    const vaults = [own("Work"), own("Gartenarbeit")];
    const fetch = fakeApi({
      "GET /api/vaults": () => json(200, vaults),
      "GET /api/files/*": (request) => {
        const vault = decodeURIComponent(new URL(request.url).pathname.split("/")[3]);
        return files[vault] ? new Response(files[vault], { status: 200, headers: { ETag: '"v1"' } }) : json(404, { error: "no such file" });
      },
      "GET /api/vaults/Gartenarbeit/tree": () => json(200, tree("Gartenarbeit", ["/Gartenarbeit/Dash/Start.md", "/Gartenarbeit/b.md"])),
    });
    const router = createMemoryRouter([{ path: "*", element: <VaultSwitcher onNewVault={vi.fn()} onMoreVaults={vi.fn()} /> }], { initialEntries: ["/notes/Work/a.md"] });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(["vaults"], vaults);
    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
    return { router, fetch };
  }

  it("opens a chosen vault at its home note", async () => {
    useEditor.setState({ activeVault: "Work" });
    const { router } = withHomes({ Gartenarbeit: home });
    const u = userEvent.setup();
    await u.click(await screen.findByRole("button", { name: "Switch vault: Work" }));
    await u.click(within(popout()).getByRole("button", { name: "Gartenarbeit" }));
    expect(useEditor.getState().activeVault).toBe("Gartenarbeit");
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Gartenarbeit/Dash/Start.md"));
  });

  it("leaves the note on screen for a vault without one, and for the vault already open", async () => {
    useEditor.setState({ activeVault: "Work" });
    const { router, fetch } = withHomes({ Work: home });
    const u = userEvent.setup();
    await u.click(await screen.findByRole("button", { name: "Switch vault: Work" }));
    await u.click(within(popout()).getByRole("button", { name: "Gartenarbeit" }));
    await waitFor(() => expect(fetch.mock.calls.some(([r]) => (r as Request).url.includes("/api/files/Gartenarbeit/"))).toBe(true));
    await u.click(await screen.findByRole("button", { name: "Switch vault: Gartenarbeit" }));
    await u.click(within(popout()).getByRole("button", { name: "Gartenarbeit" }));
    expect(router.state.location.pathname).toBe("/notes/Work/a.md");
  });
});
