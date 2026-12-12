// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeApi, json, noContent, user } from "../test/app";
import PublicationBar from "./PublicationBar";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const NOTE = "/Work/Questions.md";
const API = "/api/publications/Work/Questions.md";
// Made up for the test, as the server would make it: the code in the fragment.
const link = "https://kumbu.example.org/s#ABCDEFGHJKMNPQRSTVWXYZ0123456789";
// Local times, so the bar shows them as written whatever the test machine's time zone.
const snapshotAt = new Date("2026-11-05T14:32:00").toISOString();
const changedAt = new Date("2026-11-05T16:05:00").toISOString();

const current = { path: NOTE, snapshotAt, older: false, changedAt: null, publishedBy: "you", link };
const older = { ...current, older: true, changedAt };
const asMember = { path: NOTE, snapshotAt: null, older: null, changedAt: null, publishedBy: null, link: null };

const session = (publishEnabled = true) => () => json(200, { user, previousSignInAt: null, passwordWindowOpen: true, publishEnabled });

// The vault's list, which names the note's publication (without its link) or doesn't.
const LIST = "GET /api/vaults/Work/publications";
const listed =
  (named = () => true) =>
  () =>
    json(200, { publications: named() ? [{ path: NOTE, snapshotAt, older: false, changedAt: null, publishedBy: "you", link: null }] : [], unpublishable: [] });
const asked = (fetch: ReturnType<typeof fakeApi>, path: string) =>
  fetch.mock.calls.filter(([r]) => (r as Request).method === "GET" && new URL((r as Request).url).pathname === path).length;

function renderBar(owner = true, lastWriteAt?: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { container } = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <PublicationBar path={NOTE} owner={owner} lastWriteAt={lastWriteAt} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return container;
}

// The start notes of the bundles the note went out with, and the copy each start's publication answers.
const PLAN = "/Work/Plan.md";
const PLAN_API = "/api/publications/Work/Plan.md";
const ROADMAP = "/Work/Roadmap.md";
const ROADMAP_API = "/api/publications/Work/Roadmap.md";
const bundledIn =
  (...starts: string[]) =>
  () =>
    json(200, { publications: [], unpublishable: [], bundled: starts.map((start) => ({ path: NOTE, start })) });
const startCopy = (at: string | null, path = PLAN) => ({ path, snapshotAt: at, older: false, changedAt: null, publishedBy: "you", link, depth: 1, notes: 2 });

const bar = () => screen.findByRole("region", { name: "Publication" });

function stubClipboard() {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  return writeText;
}

describe("PublicationBar", () => {
  it("shows the link's expiry and password, and changes them in Link settings", async () => {
    const expiresAt = new Date(Date.now() + 3 * 24 * 3600 * 1000).toISOString();
    const bodies: { url: string; body: unknown }[] = [];
    const put = (url: string) => async (r: Request) => {
      bodies.push({ url, body: await r.json() });
      return noContent();
    };
    fakeApi({
      "GET /api/session": session(),
      [LIST]: listed(),
      [`GET ${API}`]: () => json(200, { ...current, expiresAt, expired: false, password: true }),
      "PUT /api/publication-expiry/Work/Questions.md": put("expiry"),
      "PUT /api/publication-password/Work/Questions.md": put("password"),
      "GET /api/publications": () => json(200, []),
      "GET /api/vaults/Work/tree": () => json(200, { damaged: 0, root: { name: "Work", path: "/Work", folders: [], notes: [] } }),
    });
    renderBar();
    const region = await bar();
    await within(region).findByText(/link works until .* · asks for a password/);
    await userEvent.click(within(region).getByRole("button", { name: "Link settings" }));
    const dialog = await screen.findByRole("dialog", { name: "Link settings" });
    expect(within(dialog).getByText("Readers give a password before the note opens.")).toBeInTheDocument();

    await userEvent.selectOptions(within(dialog).getByLabelText("Link works"), "Until you unpublish it");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await userEvent.type(within(dialog).getByLabelText("New password for readers"), "another long one");
    await userEvent.click(within(dialog).getByRole("button", { name: "Change password" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Remove password" }));

    await waitFor(() =>
      expect(bodies).toEqual([
        { url: "expiry", body: { expiresAt: null } },
        { url: "password", body: { readerPassword: "another long one" } },
        { url: "password", body: { readerPassword: null } },
      ]),
    );
  });

  it("is green when up to date", async () => {
    const writeText = stubClipboard();
    fakeApi({ "GET /api/session": session(), [LIST]: listed(), [`GET ${API}`]: () => json(200, current) });
    renderBar();
    const region = await bar();
    expect(region).toHaveAttribute("data-tone", "green");
    expect(within(region).getByText("Published, up to date")).toBeInTheDocument();
    expect(within(region).queryByRole("button", { name: "Update copy" })).not.toBeInTheDocument();
    expect(within(region).getByRole("button", { name: "Unpublish" })).toBeInTheDocument();
    await userEvent.click(within(region).getByRole("button", { name: "Copy link" }));
    expect(writeText).toHaveBeenCalledWith(link);
  });

  it("is yellow with both times when older", async () => {
    fakeApi({ "GET /api/session": session(), [LIST]: listed(), [`GET ${API}`]: () => json(200, older) });
    renderBar();
    const region = await bar();
    expect(region).toHaveAttribute("data-tone", "yellow");
    expect(within(region).getByText("Published copy is older than this note. Published 5 Nov, 14:32 · changed 16:05")).toBeInTheDocument();
    for (const name of ["Update copy", "Copy link", "Unpublish"]) expect(within(region).getByRole("button", { name })).toBeInTheDocument();
  });

  it("offers Compare where the copy is older, never where it is up to date", async () => {
    fakeApi({ "GET /api/session": session(), [LIST]: listed(), [`GET ${API}`]: () => json(200, { ...older, copied: [{ path: NOTE, version: "v1" }] }) });
    renderBar();
    expect(within(await bar()).getByRole("button", { name: "Compare" })).toBeInTheDocument();
  });

  describe("when the start's own text is not after the copy", () => {
    const bundle = { ...older, depth: 1, notes: 2 };
    const statusOf = async (published: object, lastWriteAt: string) => {
      fakeApi({ "GET /api/session": session(), [LIST]: listed(), [`GET ${API}`]: () => json(200, published) });
      renderBar(true, lastWriteAt);
      // The copy button adds a status of its own, after the bar's.
      return within(await bar()).getAllByRole("status")[0];
    };
    const before = new Date("2026-11-05T09:00:00").toISOString();

    it("says a linked note or file changed, with the time on the copy's day", async () => {
      expect(await statusOf(bundle, before)).toHaveTextContent(/^Published copy is older: a linked note or file changed 16:05 · with 1 linked note$/);
    });

    it("says the day and time when the change is on another day", async () => {
      const later = new Date("2026-11-07T08:10:00").toISOString();
      expect(await statusOf({ ...bundle, changedAt: later }, before)).toHaveTextContent(
        /^Published copy is older: a linked note or file changed 7 Nov, 08:10 · with 1 linked note$/,
      );
    });

    it("says it without a time when none is known", async () => {
      expect(await statusOf({ ...bundle, changedAt: null }, before)).toHaveTextContent(/^Published copy is older: a linked note or file changed · with 1 linked note$/);
    });

    it("counts a write at the very time of the copy as not after it", async () => {
      expect(await statusOf(bundle, snapshotAt)).toHaveTextContent(/^Published copy is older: a linked note or file changed 16:05/);
    });

    it("keeps today's text when the start itself changed after the copy", async () => {
      const after = new Date("2026-11-05T16:05:00").toISOString();
      expect(await statusOf(bundle, after)).toHaveTextContent(
        /^Published copy is older than this note\. Published 5 Nov, 14:32 · changed 16:05 · with 1 linked note$/,
      );
    });
  });

  it("updates the copy and keeps the link", async () => {
    const writeText = stubClipboard();
    let updated = false;
    const put = vi.fn(() => {
      updated = true;
      return json(200, { link, snapshotAt: changedAt, plain: [] });
    });
    fakeApi({
      "GET /api/session": session(),
      [`GET ${API}`]: () => json(200, updated ? { ...current, snapshotAt: changedAt } : older),
      [`PUT ${API}`]: put,
      "GET /api/publications": () => json(200, []),
      [LIST]: listed(),
      "GET /api/vaults/Work/tree": () => json(200, { damaged: 0, root: { name: "Work", path: "/Work", folders: [], notes: [] } }),
    });
    renderBar();
    await userEvent.click(within(await bar()).getByRole("button", { name: "Update copy" }));
    expect(put).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("Published, up to date")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Copy link" }));
    expect(writeText).toHaveBeenCalledWith(link);
  });

  it("keeps the link in no cache once the bar is gone, nor after an update", async () => {
    fakeApi({
      "GET /api/session": session(),
      [`GET ${API}`]: () => json(200, older),
      [`PUT ${API}`]: () => json(200, { link, snapshotAt: changedAt, plain: [] }),
      "GET /api/publications": () => json(200, []),
      [LIST]: listed(),
      "GET /api/vaults/Work/tree": () => json(200, { damaged: 0, root: { name: "Work", path: "/Work", folders: [], notes: [] } }),
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { unmount } = render(
      <QueryClientProvider client={queryClient}>
        <PublicationBar path={NOTE} owner />
      </QueryClientProvider>,
    );
    await userEvent.click(within(await bar()).getByRole("button", { name: "Update copy" }));
    await waitFor(() => expect(queryClient.getMutationCache().getAll()).toHaveLength(0));
    expect(queryClient.getQueryData(["publication", NOTE])).toBeDefined();
    unmount();
    await waitFor(() => expect(queryClient.getQueryCache().find({ queryKey: ["publication", NOTE] })).toBeUndefined());
  });

  it("reads older, never up to date, also without the times", async () => {
    fakeApi({ "GET /api/session": session(), [LIST]: listed(), [`GET ${API}`]: () => json(200, { ...older, snapshotAt: null, changedAt: null }) });
    renderBar();
    const region = await bar();
    expect(region).toHaveAttribute("data-tone", "yellow");
    expect(region).toHaveTextContent("Published copy is older than this note.");
    expect(region).not.toHaveTextContent("up to date");
    expect(region.textContent).not.toMatch(/\d/);
  });

  it("shows the green of its own, and says a failure as a status", async () => {
    fakeApi({
      "GET /api/session": session(),
      [`GET ${API}`]: () => json(200, current),
      [`DELETE ${API}`]: () => json(409, { error: "Work/Questions.md changed meanwhile." }),
      "GET /api/publications": () => json(200, []),
      [LIST]: listed(),
      "GET /api/vaults/Work/tree": () => json(200, { damaged: 0, root: { name: "Work", path: "/Work", folders: [], notes: [] } }),
    });
    renderBar();
    const region = await bar();
    expect(region.querySelector("[aria-hidden]")).toHaveClass("bg-success");
    await userEvent.click(within(region).getByRole("button", { name: "Unpublish" }));
    const ask = screen.getByRole("alertdialog");
    expect(ask).toHaveAccessibleName("Withdraw the link? Whoever has it can't read the note any more.");
    await userEvent.click(within(ask).getByRole("button", { name: "Unpublish" }));
    expect((await within(region).findByText("Work/Questions.md changed meanwhile.")).closest("[role=status]")).toBeInTheDocument();
  });

  it("is neutral for a member", async () => {
    fakeApi({ "GET /api/session": session(), [LIST]: listed(), [`GET ${API}`]: () => json(200, asMember) });
    renderBar(false);
    const region = await bar();
    expect(region).toHaveTextContent(/^Published by the vault's owner$/);
    expect(region).not.toHaveAttribute("data-tone");
    expect(within(region).queryByRole("button")).not.toBeInTheDocument();
    expect(region.textContent).not.toMatch(/\d/);
  });

  it("shows a member no times even if the server sent them", async () => {
    fakeApi({ "GET /api/session": session(), [LIST]: listed(), [`GET ${API}`]: () => json(200, older) });
    renderBar(false);
    const region = await bar();
    expect(region).toHaveTextContent(/^Published by the vault's owner$/);
    expect(within(region).queryByRole("button")).not.toBeInTheDocument();
  });

  it("asks for no publication of its own for an unpublished note", async () => {
    for (const owner of [true, false]) {
      const fetch = fakeApi({ "GET /api/session": session(), [LIST]: listed(() => false), [`GET ${API}`]: () => json(404, { error: "Work/Questions.md is not published." }) });
      const container = renderBar(owner);
      await waitFor(() => expect(asked(fetch, "/api/vaults/Work/publications")).toBe(1));
      await new Promise((r) => setTimeout(r, 50));
      expect(asked(fetch, API)).toBe(0);
      expect(container).toBeEmptyDOMElement();
      cleanup();
    }
  });

  it("shows no bar and asks nothing of the note while the vault's list hasn't answered", async () => {
    const fetch = fakeApi({ "GET /api/session": session(), [LIST]: () => new Promise<Response>(() => {}), [`GET ${API}`]: () => json(200, current) });
    const container = renderBar();
    await waitFor(() => expect(asked(fetch, "/api/vaults/Work/publications")).toBe(1));
    await new Promise((r) => setTimeout(r, 50));
    expect(asked(fetch, API)).toBe(0);
    expect(container).toBeEmptyDOMElement();
  });

  it("takes a published note's bar from its own read once the vault's list names it", async () => {
    const fetch = fakeApi({ "GET /api/session": session(), [LIST]: listed(), [`GET ${API}`]: () => json(200, older) });
    renderBar();
    const region = await bar();
    for (const name of ["Update copy", "Copy link", "Unpublish"]) expect(within(region).getByRole("button", { name })).toBeInTheDocument();
    expect(asked(fetch, API)).toBe(1);
  });

  it("gives a member the bar of a note the shared vault's list names", async () => {
    const fetch = fakeApi({ "GET /api/session": session(), [LIST]: listed(), [`GET ${API}`]: () => json(200, asMember) });
    renderBar(false);
    expect(await bar()).toHaveTextContent(/^Published by the vault's owner$/);
    expect(asked(fetch, "/api/vaults/Work/publications")).toBe(1);
  });

  it("still offers Unpublish for a published note while switched off", async () => {
    fakeApi({ "GET /api/session": session(false), [LIST]: listed(), [`GET ${API}`]: () => json(200, current) });
    renderBar();
    const region = await bar();
    await waitFor(() => expect(within(region).getAllByRole("button").filter((b) => !b.hasAttribute("aria-expanded")).map((b) => b.textContent)).toEqual(["Unpublish"]));
  });

  it("asks before unpublishing", async () => {
    let withdrawn = false;
    const del = vi.fn(() => {
      withdrawn = true;
      return noContent();
    });
    const readsAfter = vi.fn();
    fakeApi({
      "GET /api/session": session(),
      [`GET ${API}`]: () => {
        if (!withdrawn) return json(200, current);
        readsAfter();
        return json(404, { error: "Work/Questions.md is not published." });
      },
      [`DELETE ${API}`]: del,
      "GET /api/publications": () => json(200, []),
      [LIST]: listed(() => !withdrawn),
      "GET /api/vaults/Work/tree": () => json(200, { damaged: 0, root: { name: "Work", path: "/Work", folders: [], notes: [] } }),
    });
    renderBar();
    await userEvent.click(within(await bar()).getByRole("button", { name: "Unpublish" }));
    const ask = screen.getByRole("alertdialog");
    expect(within(ask).getByText("Withdraw the link? Whoever has it can't read the note any more.")).toBeInTheDocument();
    await userEvent.click(within(ask).getByRole("button", { name: "Keep" }));
    expect(del).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

    await userEvent.click(within(await bar()).getByRole("button", { name: "Unpublish" }));
    await userEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Unpublish" }));
    expect(del).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole("region", { name: "Publication" })).not.toBeInTheDocument());
    // Withdrawn, the list says so first: the note's own publication isn't asked again (it would answer 404).
    expect(readsAfter).not.toHaveBeenCalled();
  });

  it("turns automatic updates on and off, and says so", async () => {
    let auto = false;
    const patch = vi.fn(async (request: Request) => {
      auto = ((await request.json()) as { auto: boolean }).auto;
      return noContent();
    });
    fakeApi({
      "GET /api/session": session(),
      [`GET ${API}`]: () => json(200, { ...current, auto }),
      [`PATCH ${API}`]: patch,
      "GET /api/publications": () => json(200, []),
      [LIST]: listed(),
      "GET /api/vaults/Work/tree": () => json(200, { damaged: 0, root: { name: "Work", path: "/Work", folders: [], notes: [] } }),
    });
    renderBar();
    const region = await bar();
    const box = await within(region).findByRole("checkbox", { name: "Update automatically" });
    expect(box).not.toBeChecked();
    await userEvent.click(box);
    expect(await within(region).findByText(/updates itself 2 minutes after the last change/)).toBeInTheDocument();
    expect(within(region).getByRole("checkbox", { name: "Update automatically" })).toBeChecked();
    await userEvent.click(within(region).getByRole("checkbox", { name: "Update automatically" }));
    await waitFor(() => expect(within(region).queryByText(/updates itself/)).not.toBeInTheDocument());
    expect(patch).toHaveBeenCalledTimes(2);
  });

  it("offers automatic updates disabled while switched off, and lets them be turned off", async () => {
    fakeApi({
      "GET /api/session": session(false),
      [`GET ${API}`]: () => json(200, older),
      "GET /api/publications": () => json(200, []),
      [LIST]: listed(),
      "GET /api/vaults/Work/tree": () => json(200, { damaged: 0, root: { name: "Work", path: "/Work", folders: [], notes: [] } }),
    });
    renderBar();
    expect(await within(await bar()).findByRole("checkbox", { name: "Update automatically" })).toBeDisabled();
  });

  it("offers only Unpublish while switched off", async () => {
    const del = vi.fn(() => noContent());
    fakeApi({
      "GET /api/session": session(false),
      [`GET ${API}`]: () => json(200, older),
      [`DELETE ${API}`]: del,
      "GET /api/publications": () => json(200, []),
      [LIST]: listed(),
      "GET /api/vaults/Work/tree": () => json(200, { damaged: 0, root: { name: "Work", path: "/Work", folders: [], notes: [] } }),
    });
    renderBar();
    const region = await bar();
    await waitFor(() =>
      expect(within(region).getByText("Published. Publishing is switched off on this server, so the link reads nothing until it is on again.")).toBeInTheDocument(),
    );
    expect(within(region).queryByRole("button", { name: "Update copy" })).not.toBeInTheDocument();
    expect(within(region).queryByRole("button", { name: "Copy link" })).not.toBeInTheDocument();
    expect(within(region).getAllByRole("button").filter((b) => !b.hasAttribute("aria-expanded")).map((b) => b.textContent)).toEqual(["Unpublish"]);
    await userEvent.click(within(region).getByRole("button", { name: "Unpublish" }));
    await userEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Unpublish" }));
    expect(del).toHaveBeenCalledTimes(1);
  });

  it("names the bundle a note went out with", async () => {
    fakeApi({
      "GET /api/session": session(),
      [LIST]: () => json(200, { publications: [], unpublishable: [], bundled: [{ path: NOTE, start: "/Work/Plan.md" }] }),
      [`GET ${PLAN_API}`]: () => json(200, startCopy(snapshotAt)),
    });
    renderBar();
    const region = await bar();
    expect(region).toHaveTextContent("Published with Plan");
    expect(within(region).getByRole("link", { name: "Plan" })).toHaveAttribute("href", "/notes/Work/Plan.md");
    cleanup();
    renderBar(false);
    expect(await bar()).toHaveTextContent("Published by the vault's owner");
  });

  it("tells a member a bundled note is published, though the list names no start for her", async () => {
    fakeApi({
      "GET /api/session": session(),
      [LIST]: () => json(200, { publications: [], unpublishable: [], bundled: [{ path: NOTE, start: null }] }),
    });
    renderBar(false);
    const region = await bar();
    expect(region).toHaveTextContent("Published by the vault's owner");
    expect(within(region).queryByRole("link")).not.toBeInTheDocument();
  });

  it("a bundled note's bar turns yellow when the copy is older than the note", async () => {
    fakeApi({ "GET /api/session": session(), [LIST]: bundledIn(PLAN), [`GET ${PLAN_API}`]: () => json(200, startCopy(snapshotAt)) });
    renderBar(true, changedAt);
    const region = await bar();
    await waitFor(() => expect(region).toHaveAttribute("data-tone", "yellow"));
    // What to do, and where: the copy is updated at its start note.
    expect(within(region).getByRole("status")).toHaveTextContent(/^Published copy is older than this note\. Published 5 Nov, 14:32 · changed 16:05\. Update it from Plan\.$/);
    expect(within(region).getByRole("link", { name: "Plan" })).toHaveAttribute("href", "/notes/Work/Plan.md");
    expect(within(region).queryByRole("button", { name: "Update copy" })).not.toBeInTheDocument();
  });

  it("stays without a tone while the copy is as new as the note", async () => {
    const fetch = fakeApi({ "GET /api/session": session(), [LIST]: bundledIn(PLAN), [`GET ${PLAN_API}`]: () => json(200, startCopy(changedAt)) });
    renderBar(true, snapshotAt);
    const region = await bar();
    await waitFor(() => expect(asked(fetch, PLAN_API)).toBe(1));
    await new Promise((r) => setTimeout(r, 50));
    expect(region).not.toHaveAttribute("data-tone");
    expect(region).toHaveTextContent(/^Published with Plan$/);
  });

  it("with two bundles, yellow if one copy is older", async () => {
    fakeApi({
      "GET /api/session": session(),
      [LIST]: bundledIn(PLAN, ROADMAP),
      [`GET ${PLAN_API}`]: () => json(200, startCopy(changedAt)),
      [`GET ${ROADMAP_API}`]: () => json(200, startCopy(snapshotAt, ROADMAP)),
    });
    renderBar(true, new Date("2026-11-05T15:00:00").toISOString());
    const region = await bar();
    await waitFor(() => expect(region).toHaveAttribute("data-tone", "yellow"));
    // Only the older copy's start: Plan's copy is as new as the note.
    expect(within(region).getByRole("status")).toHaveTextContent(/^Published copy is older than this note\. Published 5 Nov, 14:32 · changed 15:00\. Update it from Roadmap\.$/);
    expect(within(region).queryByRole("link", { name: "Plan" })).not.toBeInTheDocument();
  });

  it("with two older copies, names both starts", async () => {
    fakeApi({
      "GET /api/session": session(),
      [LIST]: bundledIn(PLAN, ROADMAP),
      [`GET ${PLAN_API}`]: () => json(200, startCopy(snapshotAt)),
      [`GET ${ROADMAP_API}`]: () => json(200, startCopy(new Date("2026-11-05T15:00:00").toISOString(), ROADMAP)),
    });
    renderBar(true, changedAt);
    const region = await bar();
    await waitFor(() => expect(region).toHaveAttribute("data-tone", "yellow"));
    expect(within(region).getByRole("status")).toHaveTextContent(/^Published copy is older than this note\. Published 5 Nov, 14:32 · changed 16:05\. Update them from Plan and Roadmap\.$/);
  });

  it("a member's bar asks no start and stays 'Published by the vault's owner'", async () => {
    const fetch = fakeApi({ "GET /api/session": session(), [LIST]: () => json(200, { publications: [], unpublishable: [], bundled: [{ path: NOTE, start: null }] }) });
    renderBar(false, changedAt);
    const region = await bar();
    await new Promise((r) => setTimeout(r, 50));
    expect(region).toHaveTextContent(/^Published by the vault's owner$/);
    expect(region).not.toHaveAttribute("data-tone");
    const publications = fetch.mock.calls.filter(([r]) => new URL((r as Request).url).pathname.startsWith("/api/publications/"));
    expect(publications).toHaveLength(0);
  });

  it("keeps the start's link in no cache once the bar is gone", async () => {
    fakeApi({ "GET /api/session": session(), [LIST]: bundledIn(PLAN), [`GET ${PLAN_API}`]: () => json(200, startCopy(snapshotAt)) });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { unmount } = render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <PublicationBar path={NOTE} owner lastWriteAt={changedAt} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(async () => expect(await bar()).toHaveAttribute("data-tone", "yellow"));
    expect(queryClient.getQueryData(["publication", PLAN])).toBeDefined();
    unmount();
    await waitFor(() => expect(queryClient.getQueryCache().find({ queryKey: ["publication", PLAN] })).toBeUndefined());
  });

  it("no tone when the start's snapshotAt is null", async () => {
    const fetch = fakeApi({ "GET /api/session": session(), [LIST]: bundledIn(PLAN), [`GET ${PLAN_API}`]: () => json(200, startCopy(null)) });
    renderBar(true, changedAt);
    const region = await bar();
    await waitFor(() => expect(asked(fetch, PLAN_API)).toBe(1));
    await new Promise((r) => setTimeout(r, 50));
    expect(region).not.toHaveAttribute("data-tone");
    expect(region).not.toHaveTextContent("older");
  });

  it("folds its buttons away on a phone until asked, its state on one line", async () => {
    fakeApi({ "GET /api/session": session(), [LIST]: listed(), [`GET ${API}`]: () => json(200, current) });
    renderBar();
    const region = await bar();
    const toggle = await within(region).findByRole("button", { name: "Link and actions" });
    // The buttons stay in the page (a wide window shows them); a phone hides them while the toggle is closed.
    const buttons = document.getElementById(toggle.getAttribute("aria-controls")!)!;
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(buttons).toHaveClass("max-sm:hidden");
    expect(within(buttons).getByRole("button", { name: "Copy link" })).toBeInTheDocument();
    expect(within(region).getByText("Published, up to date")).toHaveClass("max-sm:truncate");

    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(buttons).not.toHaveClass("max-sm:hidden");
    expect(within(region).getByText("Published, up to date")).not.toHaveClass("max-sm:truncate");
  });
});
