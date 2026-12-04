// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useSession } from "../state/session";
import { fakeApi, json, noContent, renderApp, user } from "../test/app";

const skill = (o: Record<string, unknown>) => ({ description: "Does it.", path: null, source: null, lastEditor: null, byOther: false, warnings: [], canWrite: false, ...o });

function api(withoutSkills: string[] = [], overrides: Record<string, (r: Request) => Response | Promise<Response>> = {}) {
  return fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () =>
      json(200, [
        { name: "Archive", notes: 1, canWrite: true, level: "owner" },
        { name: "Skills", notes: 1, canWrite: true, level: "owner", kind: "skills" },
        { name: "Work", notes: 3, canWrite: true, level: "owner" },
      ]),
    "GET /api/skills": () =>
      json(200, {
        skills: [
          skill({ name: "work-x", location: "Work", path: "/Work/_skills/x", canWrite: true, lastEditor: "Ada" }),
          skill({ name: "mine", location: "Skills", path: "/Skills/mine", canWrite: true, warnings: ["No description"] }),
          skill({ name: "spaced", location: "My Vault", path: "/My Vault/_skills/spaced" }),
          skill({ name: "builtin", location: "system", canWrite: true }),
        ],
        withoutSkills,
      }),
    "POST /api/skills/updates/check": () => json(200, []),
    ...overrides,
  });
}

/** The links the page clicks to download, by their address; nothing is fetched. */
function clicks() {
  const links: string[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    links.push(this.getAttribute("href") ?? "");
  });
  return links;
}

/** The skill's row, opened in place. */
async function open(name: string) {
  const row = (await screen.findByText(name)).closest("li")!;
  const toggle = within(row).queryByRole("button", { expanded: false });
  if (toggle) await userEvent.click(toggle);
  return row;
}

const twoSentences = {
  "GET /api/skills": () =>
    json(200, {
      skills: [
        skill({ name: "work-x", location: "Work", path: "/Work/_skills/x", canWrite: true, lastEditor: "Ada", description: "Writes posts. Use it when asked for one." }),
        skill({ name: "mine", location: "Skills", path: "/Skills/mine", canWrite: true, warnings: ["No description"] }),
        skill({ name: "builtin", location: "system", canWrite: true }),
      ],
      withoutSkills: [],
    }),
};

const connection = (o: Record<string, unknown>) => ({
  url: "https://kumbu.example.org/mcp/c",
  actsAs: {},
  createdAt: "2026-11-01T09:00:00Z",
  lastUsedAt: null,
  expiresAt: null,
  revokedAt: null,
  state: "connected",
  reason: null,
  client: null,
  publish: [],
  ...o,
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useSession.getState().reset();
});

describe("Skills", () => {
  it("groups skills as System and From your vaults, each row its name and first sentence", async () => {
    api([], twoSentences);
    renderApp("/settings/skills/installed");
    await screen.findByText("builtin");
    const panel = screen.getByRole("tabpanel");
    expect(within(panel).getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["System", "From your vaults"]);
    expect(within(panel).getByText("built into Kumbu²")).toBeInTheDocument();
    expect(within(panel).getByText("SKILL.md files in your notes")).toBeInTheDocument();
    for (const section of within(panel).getAllByRole("region")) expect(section.getAttribute("aria-labelledby")).not.toMatch(/\s/);
    const vaults = within(panel).getByRole("region", { name: "From your vaults" });
    // The vault Skills first, then the other vaults.
    expect(within(vaults).getAllByRole("listitem").map((li) => li.querySelector(".font-mono")?.textContent)).toEqual(["mine", "work-x"]);

    const row = screen.getByText("work-x").closest("li")!;
    expect(within(row).getByText("Writes posts.")).toBeInTheDocument();
    expect(within(row).getByText("Work")).toBeInTheDocument();
    expect(within(row).queryByText(/Use it when asked/)).not.toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: "Copy to…" })).not.toBeInTheDocument();
    expect(within(screen.getByText("builtin").closest("li")!).getByText("System")).toBeInTheDocument();
    expect(within(screen.getByText("mine").closest("li")!).getByText("1 warning")).toBeInTheDocument();
  });

  it("opens a row in place: description, SKILL.md, actions and origin", async () => {
    api([], twoSentences);
    renderApp("/settings/skills/installed");
    const row = await open("work-x");
    expect(within(row).getByRole("button", { expanded: true })).toBeInTheDocument();
    expect(within(row).getByText("Writes posts. Use it when asked for one.")).toBeInTheDocument();
    expect(within(row).getByRole("link", { name: "View SKILL.md" })).toHaveAttribute("href", "/notes/Work/_skills/x/SKILL.md");
    expect(within(row).getByRole("button", { name: "Copy to…" })).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "Download .zip" })).toBeInTheDocument();
    expect(within(row).getByText("From /Work/_skills/x · last changed by Ada")).toBeInTheDocument();
    expect(within(await open("mine")).getByText("No description")).toBeInTheDocument();
    const builtin = await open("builtin");
    expect(within(builtin).queryByRole("link", { name: "View SKILL.md" })).not.toBeInTheDocument();
    expect(within(builtin).getByText("Built into Kumbu²")).toBeInTheDocument();
    // A second click closes it.
    await userEvent.click(within(row).getByRole("button", { expanded: true }));
    expect(within(row).queryByRole("button", { name: "Copy to…" })).not.toBeInTheDocument();
  });

  it("searches the skills by name, description and folder", async () => {
    api();
    renderApp("/settings/skills/installed");
    await screen.findByText("builtin");
    const search = screen.getByRole("searchbox", { name: "Search skills" });
    await userEvent.type(search, "work");
    expect(screen.getByText("work-x")).toBeInTheDocument();
    expect(screen.queryByText("mine")).not.toBeInTheDocument();
    expect(screen.queryByText("builtin")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "System" })).not.toBeInTheDocument();
    await userEvent.clear(search);
    await userEvent.type(search, "zzz");
    expect(screen.getByText("No skills match “zzz”.")).toBeInTheDocument();
  });

  it("names a copy's source only when the server verified it", async () => {
    api([], {
      "GET /api/skills": () =>
        json(200, {
          skills: [
            skill({ name: "claimed", location: "Skills", path: "/Skills/claimed", sourceUnverified: true }),
            skill({ name: "real", location: "Skills", path: "/Skills/real", source: "github:alice-example/skills/real@abc" }),
          ],
          withoutSkills: [],
        }),
    });
    renderApp("/settings/skills/installed");
    const claimed = await open("claimed");
    expect(within(claimed).getByText(/unverified origin/)).toBeInTheDocument();
    expect(within(claimed).queryByText(/from github/)).not.toBeInTheDocument();
    expect(within(await open("real")).getByText(/from github:alice-example\/skills\/real@abc/)).toBeInTheDocument();
  });

  it("offers a connection without Skills read access there, preselected", async () => {
    let body: unknown;
    api(["Claude", "Desk key"], {
      "GET /api/connections": () => json(200, [connection({ id: "c1", name: "Claude", vaults: { Work: "write" } })]),
      "PUT /api/connections/c1/vaults": async (r) => ((body = await r.json()), noContent()),
    });
    renderApp("/settings/skills/installed");
    await waitFor(() => expect(screen.getAllByRole("note")).toHaveLength(2));
    const notes = screen.getAllByRole("note");
    expect(notes[0]).toHaveTextContent("Claude can't see your skills: it has no access to the vault Skills.");
    expect(notes[1]).toHaveTextContent("Desk key can't see your skills: it has no access to the vault Skills.");
    // A key's vaults are set when it is made: the way there is a new key.
    expect(notes[1]).toHaveTextContent("An API key's vaults are set when it is made.");
    expect(within(notes[1]).getByRole("link", { name: "Open API keys" })).toHaveAttribute("href", "/settings/access/keys");
    expect(within(notes[1]).queryByRole("button")).not.toBeInTheDocument();

    await userEvent.click(within(notes[0]).getByRole("button", { name: "Give it read access…" }));
    const dialog = screen.getByRole("dialog", { name: "Change rights" });
    const skills = await within(dialog).findByRole("group", { name: "Skills" });
    expect(within(skills).getByRole("radio", { name: "Read" })).toBeChecked();
    expect(within(within(dialog).getByRole("group", { name: "Work" })).getByRole("radio", { name: "Write" })).toBeChecked();
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(body).toEqual({ vaults: { Work: "write", Skills: "read" } }));
  });

  it("asks for no connections while every one has Skills", async () => {
    const fetch = api();
    renderApp("/settings/skills/installed");
    await screen.findByText("builtin");
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
    expect(fetch.mock.calls.some(([r]) => new URL((r as Request).url).pathname === "/api/connections")).toBe(false);
  });

  it("copies a skill to Skills by default", async () => {
    let body: unknown;
    api([], { "POST /api/skills/copy": async (r) => ((body = await r.json()), json(200, { path: "/Skills/x" })) });
    renderApp("/settings/skills/installed");
    const card = await open("work-x");
    await userEvent.click(within(card).getByRole("button", { name: "Copy to…" }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Copy work-x to…" })).getByRole("button", { name: "Copy" }));
    await waitFor(() => expect(body).toEqual({ from: "/Work/_skills/x", to: "Skills" }));
  });

  it("shows the dialog's loading state while the vaults load", async () => {
    api([], { "GET /api/vaults": () => new Promise<Response>(() => {}) });
    renderApp("/settings/skills/installed");
    const card = await open("work-x");
    await userEvent.click(within(card).getByRole("button", { name: "Copy to…" }));
    expect(within(screen.getByRole("dialog", { name: "Copy work-x to…" })).getByText("Loading…")).toBeInTheDocument();
    expect(screen.queryByText(/no other vault/i)).not.toBeInTheDocument();
  });

  it("asks for another name when the name is taken", async () => {
    api([], { "POST /api/skills/copy": () => json(409, { error: "taken", type: "name-taken" }) });
    renderApp("/settings/skills/installed");
    const card = await open("work-x");
    await userEvent.click(within(card).getByRole("button", { name: "Copy to…" }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Copy work-x to…" })).getByRole("button", { name: "Copy" }));
    expect(await screen.findByLabelText("Name")).toBeInTheDocument();
  });

  it("offers a system skill as a plain .zip link", async () => {
    api();
    renderApp("/settings/skills/installed");
    const link = within(await open("builtin")).getByRole("link", { name: "Download .zip" });
    expect(link).toHaveAttribute("href", "/api/skills/zip?path=system%3Abuiltin");
    expect(link).toHaveAttribute("download");
  });

  it("asks for the password for a vault skill's .zip by default", async () => {
    const ticket = vi.fn(async (r: Request) => {
      expect(await r.json()).toEqual({ password: "secret" });
      return json(200, { ticket: "t1" });
    });
    api([], {
      "GET /api/session": () => json(200, { user, previousSignInAt: null, passwordWindowOpen: true }),
      "GET /api/account/preferences": () => json(200, { askPasswordForDownloads: true }),
      "POST /api/export/ticket": ticket,
    });
    const links = clicks();
    renderApp("/settings/skills/installed");
    const card = await open("spaced");
    await userEvent.click(within(card).getByRole("button", { name: "Download .zip" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Download spaced?" });
    expect(links).toEqual([]);
    await userEvent.type(within(dialog).getByLabelText("Your password"), "secret");
    await userEvent.click(within(dialog).getByRole("button", { name: "Download" }));

    await waitFor(() => expect(links).toEqual(["/api/skills/zip?path=%2FMy%20Vault%2F_skills%2Fspaced&ticket=t1"]));
    expect(ticket).toHaveBeenCalledTimes(1);
  });

  it("asks for the password for a vault skill's .zip when the window is closed, though the setting is off", async () => {
    api([], {
      "GET /api/session": () => json(200, { user, previousSignInAt: null, passwordWindowOpen: false }),
      "GET /api/account/preferences": () => json(200, { askPasswordForDownloads: false }),
    });
    const links = clicks();
    renderApp("/settings/skills/installed");
    const card = await open("work-x");
    await userEvent.click(within(card).getByRole("button", { name: "Download .zip" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Download work-x?" });
    expect(dialog).toHaveTextContent("It's a while since you last gave your password on this device");
    expect(links).toEqual([]);
  });

  it("downloads a vault skill's .zip without asking when the setting is off and the window open", async () => {
    const ticket = vi.fn(() => json(200, { ticket: "t1" }));
    api([], {
      "GET /api/session": () => json(200, { user, previousSignInAt: null, passwordWindowOpen: true }),
      "GET /api/account/preferences": () => json(200, { askPasswordForDownloads: false }),
      "POST /api/export/ticket": ticket,
    });
    const links = clicks();
    renderApp("/settings/skills/installed");
    const card = await open("work-x");
    await userEvent.click(within(card).getByRole("button", { name: "Download .zip" }));
    await waitFor(() => expect(links).toEqual(["/api/skills/zip?path=%2FWork%2F_skills%2Fx"]));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(ticket).not.toHaveBeenCalled();
  });

  it("offers no Move for a system skill", async () => {
    api();
    renderApp("/settings/skills/installed");
    const card = await open("builtin");
    expect(within(card).getByRole("button", { name: "Copy to…" })).toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: "Move to…" })).not.toBeInTheDocument();
    const mine = await open("mine");
    expect(within(mine).getByRole("button", { name: "Move to…" })).toBeInTheDocument();
  });

  it("keeps the tab in the URL, the selected tab neutral", async () => {
    api();
    const router = renderApp("/skills");
    await screen.findByText("builtin");
    expect(router.state.location.pathname).toBe("/settings/skills/installed");
    const tab = (n: string) => within(screen.getByRole("tablist", { name: "Skills" })).getByRole("tab", { name: n });
    expect(tab("Installed")).toHaveAttribute("aria-selected", "true");
    expect(tab("Installed").className).toContain("bg-raised");
    expect(tab("Installed").className).not.toContain("bg-accent");
    expect(tab("Try")).toHaveAttribute("href", "/settings/skills/try");
    await userEvent.click(tab("Try"));
    await waitFor(() => expect(router.state.location.pathname).toBe("/settings/skills/try"));
  });

  it("checks for updates when the tab opens and on the button, and says when", async () => {
    let checks = 0;
    api([], { "POST /api/skills/updates/check": () => (checks++, json(200, [])) });
    renderApp("/settings/skills/installed");
    await screen.findByText("builtin");
    await waitFor(() => expect(checks).toBe(1));
    await waitFor(() => expect(screen.getByRole("button", { name: "Check for updates" })).toBeEnabled());
    expect(screen.getByText("checked just now")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Check for updates" }));
    await waitFor(() => expect(checks).toBe(2));
  });

  it("shows update available, source gone and origin edited", async () => {
    api([], {
      "GET /api/skills": () =>
        json(200, {
          skills: [
            skill({ name: "fresh", location: "Skills", path: "/Skills/fresh", update: "available", canWrite: true }),
            skill({ name: "lost", location: "Skills", path: "/Skills/lost" }),
            skill({ name: "tweaked", location: "Skills", path: "/Skills/tweaked", originEdited: true }),
            skill({ name: "plain", location: "Skills", path: "/Skills/plain" }),
          ],
          withoutSkills: [],
        }),
      "POST /api/skills/updates/check": () => json(200, [{ path: "/Skills/lost", state: "gone" }, { path: "/Skills/plain", state: "current" }]),
    });
    renderApp("/settings/skills/installed");
    const row = async (n: string) => (await screen.findByText(n)).closest("li")!;
    // The state is a pill on the closed row; what to do about it is inside.
    expect(within(await row("fresh")).getByText("Update available")).toBeInTheDocument();
    expect(await within(await row("lost")).findByText("Source gone")).toBeInTheDocument();
    expect(within(await row("tweaked")).getByText("Origin edited")).toBeInTheDocument();
    expect(within(await row("plain")).queryByText(/update|gone|edited/i)).not.toBeInTheDocument();
    expect(within(await open("fresh")).getByRole("button", { name: "Review" })).toBeInTheDocument();
    expect(within(await open("tweaked")).getByText("Origin edited: no updates")).toBeInTheDocument();
    expect(within(await row("tweaked")).queryByRole("button", { name: "Review" })).not.toBeInTheDocument();
  });

  it("says publishing is switched off for a link copy, and offers no review", async () => {
    api([], {
      "GET /api/skills": () =>
        json(200, {
          skills: [
            // The stored state is kept while publishing is off, so the list may still say "available".
            skill({ name: "linked", location: "Skills", path: "/Skills/linked", source: "a skill link", update: "available", canWrite: true }),
            skill({ name: "fresh", location: "Skills", path: "/Skills/fresh", update: "available", canWrite: true }),
          ],
          withoutSkills: [],
        }),
      "POST /api/skills/updates/check": () =>
        json(200, [
          { path: "/Skills/linked", state: "publishing-off", source: "a skill link", commit: null },
          { path: "/Skills/fresh", state: "available" },
        ]),
    });
    renderApp("/settings/skills/installed");
    const sentence = "Publishing is switched off on this server, so updates from links can't be checked right now.";
    expect(await within(await open("linked")).findByText(sentence)).toBeInTheDocument();
    expect(within(await open("linked")).queryByText("Update available")).not.toBeInTheDocument();
    expect(within(await open("linked")).queryByRole("button", { name: "Review" })).not.toBeInTheDocument();
    expect(within(await open("fresh")).getByText("Update available")).toBeInTheDocument();
    expect(within(await open("fresh")).getByRole("button", { name: "Review" })).toBeInTheDocument();
    expect(within(await open("fresh")).queryByText(sentence)).not.toBeInTheDocument();
  });
});
