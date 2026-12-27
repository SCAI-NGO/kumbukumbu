// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";

const own = (name: string, extra: Record<string, unknown> = {}) => ({ name, notes: 1, embeddings: "internal", pending: false, canWrite: true, level: "owner", shared: false, ...extra });
const secret = "kumbu_Ab12Cd34Ef56Gh78Ij90Kl12Mn34Op56";
const password = "K7QM-ABCD-EFGH-JKMN-PQRS-TVWX-YZ01-2345-6789-ABCD-EFGH-JKMN-PQRS";
const share = { id: "s1", username: "ada.s1", label: "Laptop", vaults: { Home: "write" }, createdAt: "2026-10-01T09:00:00Z", lastUsedAt: null, revokedAt: null, expiresAt: null, lostVaults: [] };
const connection = {
  id: "c1",
  name: "Claude",
  url: "https://kumbu.example.org/mcp/c/Zk3-connection-token",
  vaults: { Home: "write" },
  actsAs: {},
  createdAt: "2026-10-01T09:00:00Z",
  lastUsedAt: null,
  expiresAt: null,
  revokedAt: null,
  state: "waiting",
  reason: null,
  client: null,
  publish: [],
};

function api(overrides: Record<string, (r: Request) => Response | Promise<Response>> = {}) {
  return fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null, passwordWindowOpen: true, curlEnabled: true }),
    "GET /api/vaults": () => json(200, [own("Work"), own("Home"), own("Skills", { kind: "skills" })]),
    "GET /api/keys": () => json(200, []),
    "GET /api/connections": () => json(200, []),
    "GET /api/dav-shares": () => json(200, { enabled: true, shares: [] }),
    ...overrides,
  });
}

const kinds = (dialog: HTMLElement) => within(dialog).getByRole("radiogroup", { name: "How does it connect?" });
const kind = (dialog: HTMLElement, name: string) => within(kinds(dialog)).getByRole("radio", { name: new RegExp(`^${name}`) });
const vault = (dialog: HTMLElement, name: string) => within(dialog).getByRole("group", { name: new RegExp(`^${name}`) });
const rows = (dialog: HTMLElement) => within(within(dialog).getByRole("group", { name: "Vaults" })).getAllByRole("group").map((g) => g.getAttribute("aria-label") ?? g.querySelector("legend")?.textContent);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useSession.getState().reset();
});

describe("the new-access dialog (UX package spec §8)", () => {
  it.each([
    ["keys", "New key", "New API key", "API key", "Create key"],
    ["apps", "Connect an app", "Connect an app", "App", "Connect app"],
    ["dav", "New share", "New WebDAV share", "Drive", "Create share"],
  ])("opens from the %s tab's button with its kind chosen, the kind's title and button", async (tab, button, title, card, create) => {
    api();
    renderApp(`/settings/access/${tab}`);
    await userEvent.click(await screen.findByRole("button", { name: button }));
    const dialog = screen.getByRole("dialog", { name: title });

    expect(within(kinds(dialog)).getAllByRole("radio").map((r) => r.closest("label")!.querySelector("strong")!.textContent)).toEqual(["App", "API key", "Drive"]);
    expect(kind(dialog, card)).toBeChecked();
    expect(within(dialog).getByRole("button", { name: create })).toBeDisabled();
    // A drive is for a file manager, the others for an agent (ADR 0228).
    expect(within(dialog).queryAllByText(/^What an agent reads goes to the company behind its AI/)).toHaveLength(tab === "dav" ? 0 : 1);
  });

  it("follows the chosen kind: title, placeholder, instructions, May fetch and the button", async () => {
    api();
    renderApp("/settings/access/keys");
    await userEvent.click(await screen.findByRole("button", { name: "New key" }));
    let dialog = screen.getByRole("dialog", { name: "New API key" });
    expect(within(dialog).getByLabelText("Name")).toHaveAttribute("placeholder", "e.g. Claude Code on my laptop");
    expect(await within(dialog).findByRole("switch", { name: "May fetch from the web" })).toBeInTheDocument();
    expect(within(dialog).queryByText("Instructions for")).not.toBeInTheDocument();

    await userEvent.click(kind(dialog, "App"));
    dialog = screen.getByRole("dialog", { name: "Connect an app" });
    expect(within(dialog).getByLabelText("Name")).toHaveAttribute("placeholder", "e.g. Work");
    expect(within(dialog).getByText("Instructions for")).toBeInTheDocument();
    expect(within(dialog).queryByRole("switch", { name: "May fetch from the web" })).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Connect app" })).toBeInTheDocument();

    await userEvent.click(kind(dialog, "Drive"));
    dialog = screen.getByRole("dialog", { name: "New WebDAV share" });
    expect(within(dialog).getByLabelText("Name")).toHaveAttribute("placeholder", "e.g. My laptop");
    expect(within(dialog).queryByRole("switch", { name: "May fetch from the web" })).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Create share" })).toBeInTheDocument();
  });

  it("keeps the name and the rights when the kind changes", async () => {
    api();
    renderApp("/settings/access/keys");
    await userEvent.click(await screen.findByRole("button", { name: "New key" }));
    const dialog = screen.getByRole("dialog", { name: "New API key" });
    await userEvent.type(within(dialog).getByLabelText("Name"), "Laptop");
    await userEvent.click(within(vault(dialog, "Work")).getByLabelText("Write"));
    await userEvent.click(kind(dialog, "Drive"));

    expect(within(dialog).getByLabelText("Name")).toHaveValue("Laptop");
    expect(within(vault(dialog, "Work")).getByLabelText("Write")).toBeChecked();
    expect(within(dialog).getByRole("button", { name: "Create share" })).toBeEnabled();
  });

  it("shows the vaults as a matrix of None, Read, Write and Maintain, Maintain in coral, with the hint", async () => {
    api();
    renderApp("/settings/access/keys");
    await userEvent.click(await screen.findByRole("button", { name: "New key" }));
    const dialog = screen.getByRole("dialog", { name: "New API key" });
    const work = vault(dialog, "Work");

    expect(within(work).getAllByRole("radio").map((r) => r.getAttribute("aria-label"))).toEqual(["None", "Read", "Write", "Maintain"]);
    expect(within(work).getByLabelText("None")).toBeChecked();
    expect(within(work).getByLabelText("Maintain")).toHaveClass("accent-warning");
    expect(within(work).getByLabelText("Write")).toHaveClass("accent-accent");
    expect(dialog).toHaveTextContent("Write is enough for most agents. Maintain also changes the vault's structure: the board's columns, checkpoints.");
  });

  it("starts Skills at Read for an app or a key, not for a drive", async () => {
    api();
    renderApp("/settings/access/keys");
    await userEvent.click(await screen.findByRole("button", { name: "New key" }));
    const dialog = screen.getByRole("dialog", { name: "New API key" });
    await waitFor(() => expect(within(vault(dialog, "Skills")).getByLabelText("Read")).toBeChecked());

    await userEvent.click(kind(dialog, "Drive"));
    expect(within(vault(dialog, "Skills")).getByLabelText("None")).toBeChecked();
    await userEvent.click(kind(dialog, "App"));
    expect(within(vault(dialog, "Skills")).getByLabelText("Read")).toBeChecked();
  });

  it("greys the button out while it can't be pressed, never a dimmed accent", async () => {
    api();
    renderApp("/settings/access/keys");
    await userEvent.click(await screen.findByRole("button", { name: "New key" }));
    const create = within(screen.getByRole("dialog", { name: "New API key" })).getByRole("button", { name: "Create key" });
    expect(create).toBeDisabled();
    expect(create).toHaveClass("disabled:bg-raised", "disabled:text-dim");
    expect(create).not.toHaveClass("disabled:opacity-40");
  });

  it("shows the expiry as a segmented control, 90 days chosen, in the neutral state", async () => {
    api();
    renderApp("/settings/access/apps");
    await userEvent.click(await screen.findByRole("button", { name: "Connect an app" }));
    const expiry = within(screen.getByRole("dialog", { name: "Connect an app" })).getByRole("group", { name: "Expires after" });
    expect(within(expiry).getByLabelText("90 days")).toBeChecked();
    expect(within(expiry).getByLabelText("90 days").closest("label")).toHaveClass("has-checked:bg-raised");
  });

  it("a share made from the keys tab shows its password on the WebDAV tab", async () => {
    const bodies: unknown[] = [];
    api({ "POST /api/dav-shares": async (r) => (bodies.push(await r.json()), json(201, { password, share })) });
    const router = renderApp("/settings/access/keys");
    await userEvent.click(await screen.findByRole("button", { name: "New key" }));
    const dialog = screen.getByRole("dialog", { name: "New API key" });
    await userEvent.click(kind(dialog, "Drive"));
    await userEvent.type(within(dialog).getByLabelText("Name"), "Laptop");
    await userEvent.click(within(vault(dialog, "Home")).getByLabelText("Write"));
    await userEvent.click(within(dialog).getByRole("button", { name: "Create share" }));

    expect(await screen.findByText(password)).toBeInTheDocument();
    expect(bodies).toEqual([{ label: "Laptop", vaults: { Home: "write" }, expiresInDays: 90 }]);
    await waitFor(() => expect(router.state.location.pathname).toBe("/settings/access/dav"));
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
  });

  it("a key made from the apps tab is shown once, then the keys tab", async () => {
    api({ "POST /api/keys": () => json(201, { key: secret, apiKey: { id: "k2", name: "Laptop", prefix: "Ab12Cd", vaults: { Home: "write" }, createdAt: "2026-10-01T09:00:00Z", lastUsedAt: null, revokedAt: null, expiresAt: null, publish: [] } }) });
    const router = renderApp("/settings/access/apps");
    await userEvent.click(await screen.findByRole("button", { name: "Connect an app" }));
    const dialog = screen.getByRole("dialog", { name: "Connect an app" });
    await userEvent.click(kind(dialog, "API key"));
    await userEvent.type(within(dialog).getByLabelText("Name"), "Laptop");
    await userEvent.click(within(vault(dialog, "Home")).getByLabelText("Write"));
    await userEvent.click(within(dialog).getByRole("button", { name: "Create key" }));

    expect(await screen.findByText(secret)).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/settings/access/keys");
  });
});

describe("Agent access… for a vault", () => {
  const forHome = { pathname: "/settings/access/apps", state: { agentAccess: "Home" } };

  it("opens as “Give an agent access”, App chosen, the vault pinned first, marked and at Write", async () => {
    api();
    renderApp(forHome);
    const dialog = await screen.findByRole("dialog", { name: "Give an agent access" });

    expect(kind(dialog, "App")).toBeChecked();
    await waitFor(() => expect(rows(dialog)[0]).toMatch(/^Home/));
    const home = vault(dialog, "Home");
    expect(home).toHaveTextContent("from menu");
    expect(home).toHaveClass("bg-surface-2");
    expect(within(home).getByLabelText("Write")).toBeChecked();
    expect(within(vault(dialog, "Work")).getByLabelText("None")).toBeChecked();
    // The title stays with the door, whatever the kind.
    await userEvent.click(kind(dialog, "API key"));
    expect(screen.getByRole("dialog", { name: "Give an agent access" })).toBeInTheDocument();
  });

  it("connects an app for the vault, and the reveal follows", async () => {
    const bodies: unknown[] = [];
    api({ "POST /api/connections": async (r) => (bodies.push(await r.json()), json(201, connection)) });
    renderApp(forHome);
    const dialog = await screen.findByRole("dialog", { name: "Give an agent access" });
    await waitFor(() => expect(within(vault(dialog, "Skills")).getByLabelText("Read")).toBeChecked());
    await userEvent.type(within(dialog).getByLabelText("Name"), "Claude");
    await userEvent.click(within(dialog).getByRole("button", { name: "Connect app" }));

    expect(await screen.findByText(connection.url)).toBeInTheDocument();
    expect(bodies).toEqual([{ name: "Claude", vaults: { Home: "write", Skills: "read" }, expiresInDays: 90 }]);
  });

  it("is asked once: closing it leaves the page without it", async () => {
    api();
    const router = renderApp(forHome);
    const dialog = await screen.findByRole("dialog", { name: "Give an agent access" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog", { name: "Give an agent access" })).not.toBeInTheDocument();
    expect(router.state.location.state).toBeNull();
    expect(router.state.location.pathname).toBe("/settings/access/apps");
  });

  it("pins nothing for a vault the list doesn't have", async () => {
    api();
    renderApp({ pathname: "/settings/access/apps", state: { agentAccess: "Gone" } });
    const dialog = await screen.findByRole("dialog", { name: "Give an agent access" });
    await waitFor(() => expect(rows(dialog)).toHaveLength(3));
    expect(dialog).not.toHaveTextContent("from menu");
  });
});

describe("Not for AI in the new-access dialog (ADR 0144)", () => {
  it("warns in the warning colour on the row of a vault marked Not for AI once it gets a right, not for a drive", async () => {
    api({ "GET /api/vaults": () => json(200, [own("Work"), own("Home", { notForAi: true }), own("Skills", { kind: "skills" })]) });
    renderApp("/settings/access/keys");
    await userEvent.click(await screen.findByRole("button", { name: "New key" }));
    const dialog = screen.getByRole("dialog", { name: "New API key" });
    const home = await waitFor(() => vault(dialog, "Home"));
    const sentence = "Home is marked Not for AI. This access lets an agent read it all the same.";
    expect(home).not.toHaveTextContent(sentence);

    await userEvent.click(within(home).getByLabelText("Read"));
    expect(within(home).getByText(sentence)).toHaveClass("text-warning");

    await userEvent.click(kind(dialog, "Drive"));
    expect(home).not.toHaveTextContent(sentence);
  });
});

describe("drives in the new-access dialog (ADR 0227)", () => {
  const cloud = (agentsRead: boolean) => own("Cloud", { kind: "webdav", canWrite: false, agentsRead });
  const open = async (agentsRead: boolean) => {
    api({ "GET /api/vaults": () => json(200, [own("Work"), cloud(agentsRead), own("Skills", { kind: "skills" })]) });
    renderApp("/settings/access/keys");
    await userEvent.click(await screen.findByRole("button", { name: "New key" }));
    const dialog = screen.getByRole("dialog", { name: "New API key" });
    return { dialog, drive: await waitFor(() => vault(dialog, "Cloud")) };
  };

  it("offers an agent Read at most on a drive, and says where its owner hasn't let agents read it yet", async () => {
    const { dialog, drive } = await open(false);
    expect(within(drive).getAllByRole("radio").map((r) => r.getAttribute("aria-label"))).toEqual(["None", "Read"]);
    expect(within(vault(dialog, "Work")).getAllByRole("radio")).toHaveLength(4);

    await userEvent.click(within(drive).getByLabelText("Read"));
    expect(within(drive).getByText("Agents can't read Cloud until you allow it in the drive's settings.")).toHaveClass("text-warning");
  });

  it("says that agents only read a drive her agents may read", async () => {
    const { drive } = await open(true);
    await userEvent.click(within(drive).getByLabelText("Read"));
    expect(within(drive).getByText("Agents only read a drive.")).toBeInTheDocument();
    expect(drive).not.toHaveTextContent("until you allow it");
  });

  it("warns once the drive and a private vault are covered together, not for the drive with the Skills an agent starts with", async () => {
    const { dialog, drive } = await open(true);
    await userEvent.click(within(drive).getByLabelText("Read"));
    expect(within(dialog).queryByRole("note")).not.toBeInTheDocument();
    await userEvent.click(within(vault(dialog, "Work")).getByLabelText("Read"));
    expect(within(dialog).getByRole("note")).toHaveTextContent("Others may be able to change the files on Cloud.");
  });

  it("starts with Read, not Write, for an agent given access from a drive's menu", async () => {
    api({ "GET /api/vaults": () => json(200, [own("Work"), cloud(true)]) });
    renderApp({ pathname: "/settings/access/apps", state: { agentAccess: "Cloud" } });
    const dialog = await screen.findByRole("dialog", { name: "Give an agent access" });
    await waitFor(() => expect(within(vault(dialog, "Cloud")).getByLabelText("Read")).toBeChecked());
  });
});
