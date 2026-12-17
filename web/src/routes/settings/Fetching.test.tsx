// SPDX-License-Identifier: AGPL-3.0-or-later
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../../state/editor";
import { useSession } from "../../state/session";
import { fakeApi, json, noContent, renderApp, user } from "../../test/app";

const grafana = {
  id: "s1",
  hosts: ["grafana.example.com"],
  prefixes: ["/api/"],
  label: "Grafana",
  createdAt: "2026-11-30T10:00:00Z",
  headers: [{ id: "h1", name: "Authorization", prefix: "Bearer", lastFour: "3f2a" }],
  uses: 400,
  recentUses: 112,
  lastApp: "Claude Code",
  lastVault: "Work",
};
const data = {
  id: "s2",
  hosts: ["*.data.gv.at"],
  prefixes: [],
  label: null,
  createdAt: "2026-11-30T10:00:00Z",
  headers: [],
  uses: 1,
  recentUses: 1,
  lastApp: "web app",
  lastVault: null,
};
const quiet = { ...data, id: "s3", hosts: ["quiet.example"], uses: 0, recentUses: 0, lastApp: null };
const view = (extra: object = {}) => ({ sites: [grafana, data, quiet], unopenable: false, anyHostOffered: false, anyHost: false, ...extra });

type Handlers = Record<string, (r: Request) => Response | Promise<Response>>;

function api(overrides: Handlers = {}, curl = true) {
  return fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null, passwordWindowOpen: true, curlEnabled: curl }),
    "GET /api/vaults": () => json(200, [{ name: "Work", notes: 3, embeddings: "internal", level: "owner" }]),
    "GET /api/account/preferences": () => json(200, { askPasswordForDownloads: true }),
    "GET /api/vault-events": () => json(200, []),
    "GET /api/account/storage": () => json(200, { used: 4096, limit: null }),
    "GET /api/account/embeddings-key": () => json(200, { offered: false, keySaved: false, last4: null, refusedAt: null }),
    "GET /api/account/fetch-sites": () => json(200, view()),
    ...overrides,
  });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useSession.getState().reset();
  useEditor.getState().reset();
});

const section = () => screen.findByRole("region", { name: "Fetching from the web" });
const sites = async () => within(await section()).findByRole("region", { name: "Sites your agents may fetch from" });
/** A site's row, by its title: its name, else its hosts. */
const item = async (title: string) => within(await sites()).findByRole("listitem", { name: title });
const dialog = (name: string) => screen.findByRole("dialog", { name });
/** The hosts the dialog holds, as tokens. */
const tokens = (form: HTMLElement) =>
  within(within(form).getByRole("list", { name: "Hosts to fetch from" }))
    .queryAllByRole("listitem")
    .map((t) => t.firstChild?.textContent);
const prefixes = (form: HTMLElement) => within(form).getByLabelText("Path prefixes");
const sends = (form: HTMLElement) => within(form).getByRole("group", { name: "What an agent sends" });

describe("Settings, Data sources: Web fetching", () => {
  it("isn't there where the server doesn't fetch", async () => {
    const fetch = api({}, false);
    renderApp("/settings/data-sources/web-fetching");
    expect(await screen.findByText("This server offers no data sources.")).toBeInTheDocument();
    expect(fetch.mock.calls.some(([r]) => new URL((r as Request).url).pathname === "/api/account/fetch-sites")).toBe(false);
  });

  it("is no longer marked as a preview", async () => {
    api();
    renderApp("/settings/data-sources/web-fetching");
    const region = await section();
    expect(within(region).queryByText("Preview")).not.toBeInTheDocument();
    expect(within(region).queryByRole("link", { name: "Tell us what you use it for" })).not.toBeInTheDocument();
  });

  it("says in a caution callout what allowing a site trusts it with, and in the dialog that a prefix doesn't move the boundary", async () => {
    api();
    renderApp("/settings/data-sources/web-fetching");
    const caution = within(await section()).getByRole("note");
    expect(caution).toHaveTextContent("Allowing a site trusts it with whatever an agent of yours puts into a URL, your notes included.");
    expect(caution).toHaveClass("bg-warning/10");
    await userEvent.click(await within(await section()).findByRole("button", { name: "Add a site…" }));
    const form = await dialog("Add a site");
    expect(prefixes(form)).toHaveAccessibleDescription(
      "One per line, such as /api/v1/; none for the whole host. A prefix narrows what agents fetch, but the host is the boundary: allow only hosts you trust as a whole.",
    );
  });

  it("lists the sites by name, else by host, with their keys masked, their usage and what a wildcard matches", async () => {
    api();
    renderApp("/settings/data-sources/web-fetching");
    const site = await item("Grafana");
    expect(site).toHaveTextContent("grafana.example.com");
    expect(site).toHaveTextContent("/api/");
    expect(site).toHaveTextContent("Bearer …3f2a");
    // Read out as a person would say it, never as "dot dot dot three f two a".
    expect(within(site).getByText("key ending in 3 f 2 a")).toHaveClass("sr-only");
    expect(within(site).getByText("…3f2a")).toHaveAttribute("aria-hidden", "true");
    expect(site).toHaveTextContent("112 fetches in the last 7 days, last by Claude Code in /Work");

    const wildcard = await item("*.data.gv.at");
    expect(within(wildcard).getByText("*.data.gv.at")).toHaveClass("font-mono");
    expect(wildcard).toHaveTextContent("No key");
    expect(wildcard).toHaveTextContent("Matches a.data.gv.at and b.c.data.gv.at, not data.gv.at");
    expect(wildcard).toHaveTextContent("1 fetch in the last 7 days, last by web app");
    expect(wildcard).not.toHaveTextContent(" in /");
    expect(await item("quiet.example")).toHaveTextContent("No fetches in the last 90 days");
    expect(within(site).getByRole("button", { name: "Edit…" })).toBeInTheDocument();
  });

  it("links the usage line to the fetch log of the last fetch's vault, where there is one", async () => {
    api({ "GET /api/vaults/Work/fetches": () => json(200, { days: 7, summary: [], entries: [] }) });
    const router = renderApp("/settings/data-sources/web-fetching");
    const site = await item("Grafana");
    const link = within(site).getByRole("link", { name: "Fetch log of /Work" });
    expect(link).toHaveTextContent(/^Fetch log$/);
    expect(link).toHaveAttribute("href", "/history/Work/fetch-log");
    // No vault (a URL to the output, or one she no longer has): nothing to link to.
    expect(within(await item("*.data.gv.at")).queryByRole("link")).not.toBeInTheDocument();
    expect(within(await item("quiet.example")).queryByRole("link")).not.toBeInTheDocument();

    await userEvent.click(link);
    await waitFor(() => expect(router.state.location.pathname).toBe("/history/Work/fetch-log"));
  });

  it("adds a site in a dialog, name first, hosts as tokens, its token sent as Bearer, with what an agent sends masked", async () => {
    const bodies: unknown[] = [];
    api({ "POST /api/account/fetch-sites": async (r) => (bodies.push(await r.json()), json(201, grafana)) });
    renderApp("/settings/data-sources/web-fetching");
    await userEvent.click(await within(await section()).findByRole("button", { name: "Add a site…" }));
    const form = await dialog("Add a site");
    const name = within(form).getByLabelText("Name");
    expect(name).toHaveFocus();
    await userEvent.type(name, "Grafana");
    await userEvent.type(within(form).getByLabelText("Hosts"), "grafana.example.com{Enter}");
    expect(tokens(form)).toEqual(["grafana.example.com"]);
    expect(within(form).getByLabelText("Hosts")).toHaveValue("");
    // The paths are behind a disclosure, closed for a new site.
    const paths = within(form).getByText("Limit to paths");
    expect(paths.closest("details")).not.toHaveAttribute("open");
    await userEvent.click(paths);
    await userEvent.type(prefixes(form), "/api/");
    expect(within(form).getByLabelText("How it's sent")).toHaveValue("bearer");
    const token = within(form).getByLabelText("Key or token (optional)");
    expect(token).toHaveAttribute("type", "password");
    await userEvent.type(token, "glsa_secret3f2a");

    const warning = within(form).getByRole("note");
    expect(warning).toHaveTextContent("Whoever runs this server sees the key while an app of yours uses it. Use one the site lets you limit and revoke.");
    expect(warning).toHaveClass("bg-warning/10");
    expect(sends(form)).toHaveTextContent('curl -H "Authorization: Bearer ••••3f2a');
    expect(sends(form)).toHaveTextContent("key ending in 3 f 2 a");
    expect(sends(form)).toHaveTextContent("https://grafana.example.com/api/…");
    expect(sends(form)).not.toHaveTextContent("glsa_secret");

    await userEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(bodies).toEqual([
        {
          hosts: ["grafana.example.com"],
          prefixes: ["/api/"],
          label: "Grafana",
          headers: [{ name: "Authorization", prefix: "Bearer", value: "glsa_secret3f2a" }],
        },
      ]),
    );
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add a site" })).not.toBeInTheDocument());
  });

  it("adds a site without a key, takes a host still being typed along, and says under a wildcard host what it matches", async () => {
    const bodies: unknown[] = [];
    api({ "POST /api/account/fetch-sites": async (r) => (bodies.push(await r.json()), json(201, data)) });
    renderApp("/settings/data-sources/web-fetching");
    await userEvent.click(await within(await section()).findByRole("button", { name: "Add a site…" }));
    const form = await dialog("Add a site");
    const hosts = within(form).getByLabelText("Hosts");
    await userEvent.type(hosts, "*.data.gv.at{Enter}open.example");
    expect(hosts).toHaveAccessibleDescription(expect.stringContaining("Matches a.data.gv.at and b.c.data.gv.at, not data.gv.at"));
    expect(hosts).toHaveAccessibleDescription(expect.stringContaining("*.example.com covers its subdomains · :8080 if not 443"));
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(bodies).toEqual([{ hosts: ["*.data.gv.at", "open.example"], prefixes: [], label: null, headers: [] }]));
  });

  it("takes pasted hosts apart and removes a token by its button", async () => {
    api();
    renderApp("/settings/data-sources/web-fetching");
    await userEvent.click(await within(await section()).findByRole("button", { name: "Add a site…" }));
    const form = await dialog("Add a site");
    const hosts = within(form).getByLabelText("Hosts");
    hosts.focus();
    await userEvent.paste("a.example, b.example c.example");
    await userEvent.keyboard("{Enter}");
    expect(tokens(form)).toEqual(["a.example", "b.example", "c.example"]);
    await userEvent.click(within(form).getByRole("button", { name: "Remove host b.example" }));
    expect(tokens(form)).toEqual(["a.example", "c.example"]);
    expect(hosts).toHaveFocus();
  });

  it("sends a key as a custom header, several headers added and removed by keyboard", async () => {
    const bodies: unknown[] = [];
    api({ "POST /api/account/fetch-sites": async (r) => (bodies.push(await r.json()), json(201, grafana)) });
    renderApp("/settings/data-sources/web-fetching");
    await userEvent.click(await within(await section()).findByRole("button", { name: "Add a site…" }));
    const form = await dialog("Add a site");
    await userEvent.type(within(form).getByLabelText("Hosts"), "api.elevenlabs.io{Enter}");
    await userEvent.selectOptions(within(form).getByLabelText("How it's sent"), "Custom header");

    const first = within(form).getByRole("group", { name: "Header 1" });
    expect(within(first).getByLabelText("Name")).toHaveValue("");
    await userEvent.type(within(first).getByLabelText("Name"), "xi-api-key");
    await userEvent.type(within(first).getByLabelText("Value"), "sk_eleven_9b1c");

    within(form).getByRole("button", { name: "Add a header" }).focus();
    await userEvent.keyboard("{Enter}");
    const second = within(form).getByRole("group", { name: "Header 2" });
    expect(within(second).getByLabelText("Name")).toHaveFocus();
    await userEvent.type(within(second).getByLabelText("Name"), "X-Org");
    await userEvent.type(within(second).getByLabelText("Value"), "org-12345678");
    within(form).getByRole("button", { name: "Add a header" }).focus();
    await userEvent.keyboard("{Enter}");
    within(within(form).getByRole("group", { name: "Header 3" }))
      .getByRole("button", { name: "Remove header 3" })
      .focus();
    await userEvent.keyboard("{Enter}");
    expect(within(form).queryByRole("group", { name: "Header 3" })).not.toBeInTheDocument();

    expect(sends(form)).toHaveTextContent('-H "xi-api-key: ••••9b1c');
    expect(sends(form)).toHaveTextContent('-H "X-Org: ••••5678');

    await userEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(bodies).toEqual([
        {
          hosts: ["api.elevenlabs.io"],
          prefixes: [],
          label: null,
          headers: [
            { name: "xi-api-key", prefix: "", value: "sk_eleven_9b1c" },
            { name: "X-Org", prefix: "", value: "org-12345678" },
          ],
        },
      ]),
    );
  });

  it("sends a user name and password as Basic auth", async () => {
    const bodies: unknown[] = [];
    api({ "POST /api/account/fetch-sites": async (r) => (bodies.push(await r.json()), json(201, grafana)) });
    renderApp("/settings/data-sources/web-fetching");
    await userEvent.click(await within(await section()).findByRole("button", { name: "Add a site…" }));
    const form = await dialog("Add a site");
    await userEvent.type(within(form).getByLabelText("Hosts"), "dav.example{Enter}");
    await userEvent.selectOptions(within(form).getByLabelText("How it's sent"), "Basic auth");
    await userEvent.type(within(form).getByLabelText("User name"), "ada");
    expect(within(form).getByLabelText("Password")).toHaveAttribute("type", "password");
    await userEvent.type(within(form).getByLabelText("Password"), "pässword");
    const value = btoa(String.fromCharCode(...new TextEncoder().encode("ada:pässword")));
    expect(sends(form)).toHaveTextContent(`-H "Authorization: Basic ••••${value.slice(-4)}`);
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(bodies).toEqual([{ hosts: ["dav.example"], prefixes: [], label: null, headers: [{ name: "Authorization", prefix: "Basic", value }] }]),
    );
  });

  it("edits a site, keeping a saved value by its id and never showing it", async () => {
    const bodies: unknown[] = [];
    api({ "PUT /api/account/fetch-sites/s1": async (r) => (bodies.push(await r.json()), json(200, grafana)) });
    renderApp("/settings/data-sources/web-fetching");
    await userEvent.click(within(await item("Grafana")).getByRole("button", { name: "Edit…" }));
    const form = await dialog("Edit Grafana");
    expect(tokens(form)).toEqual(["grafana.example.com"]);
    // A site that has paths shows them.
    expect(within(form).getByText("Limit to paths").closest("details")).toHaveAttribute("open");
    expect(prefixes(form)).toHaveValue("/api/");
    expect(within(form).getByLabelText("How it's sent")).toHaveValue("bearer");
    const replace = within(form).getByRole("button", { name: "Replace" });
    expect(replace.parentElement).toHaveTextContent("Key or token ••••3f2akey ending in 3 f 2 a");
    expect(within(form).queryByLabelText("Key or token (optional)")).not.toBeInTheDocument();
    await userEvent.clear(within(form).getByLabelText("Name"));
    await userEvent.type(within(form).getByLabelText("Name"), "Dashboards");

    await userEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(bodies).toEqual([
        { hosts: ["grafana.example.com"], prefixes: ["/api/"], label: "Dashboards", headers: [{ id: "h1", name: "Authorization", prefix: "Bearer" }] },
      ]),
    );
  });

  it("drops a saved key when it is to be sent another way", async () => {
    const bodies: unknown[] = [];
    api({ "PUT /api/account/fetch-sites/s1": async (r) => (bodies.push(await r.json()), json(200, grafana)) });
    renderApp("/settings/data-sources/web-fetching");
    await userEvent.click(within(await item("Grafana")).getByRole("button", { name: "Edit…" }));
    const form = await dialog("Edit Grafana");
    await userEvent.selectOptions(within(form).getByLabelText("How it's sent"), "Basic auth");
    expect(within(form).queryByRole("button", { name: "Replace" })).not.toBeInTheDocument();
    await userEvent.type(within(form).getByLabelText("User name"), "ada");
    await userEvent.type(within(form).getByLabelText("Password"), "secret-pass");
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ headers: [{ name: "Authorization", prefix: "Basic", value: btoa("ada:secret-pass") }] });
  });

  it("asks for a key's value again when an edit gains a host, with the server's error on the field", async () => {
    const bodies: unknown[] = [];
    const again = "Enter the value of Authorization again to send it to a new host.";
    api({
      "PUT /api/account/fetch-sites/s1": async (r) => {
        bodies.push(await r.json());
        return bodies.length === 1 ? json(400, { error: again, code: "values-again" }) : json(200, grafana);
      },
    });
    renderApp("/settings/data-sources/web-fetching");
    await userEvent.click(within(await item("Grafana")).getByRole("button", { name: "Edit…" }));
    const form = await dialog("Edit Grafana");
    await userEvent.type(within(form).getByLabelText("Hosts"), "grafana2.example.com{Enter}");
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));

    const token = await within(form).findByLabelText("Key or token (optional)");
    expect(token).toHaveAttribute("aria-invalid", "true");
    expect(token).toHaveAccessibleDescription(expect.stringContaining(again));
    expect(token).toHaveFocus();
    await userEvent.type(token, "glsa_new_secret_77aa");
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[1]).toEqual({
      hosts: ["grafana.example.com", "grafana2.example.com"],
      prefixes: ["/api/"],
      label: "Grafana",
      headers: [{ id: "h1", name: "Authorization", prefix: "Bearer", value: "glsa_new_secret_77aa" }],
    });
  });

  it("asks for every kept value at once when an edit gains a host", async () => {
    const two = {
      ...grafana,
      headers: [
        { id: "h1", name: "Authorization", prefix: "Bearer", lastFour: "3f2a" },
        { id: "h2", name: "X-Org-Id", prefix: "", lastFour: "0001" },
      ],
    };
    const again = "Enter the values of Authorization and X-Org-Id again to send them to a new host.";
    api({
      "GET /api/account/fetch-sites": () => json(200, view({ sites: [two] })),
      "PUT /api/account/fetch-sites/s1": () => json(400, { error: again, code: "values-again" }),
    });
    renderApp("/settings/data-sources/web-fetching");
    await userEvent.click(within(await item("Grafana")).getByRole("button", { name: "Edit…" }));
    const form = await dialog("Edit Grafana");
    await userEvent.type(within(form).getByLabelText("Hosts"), "grafana2.example.com{Enter}");
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));

    const first = await within(within(form).getByRole("group", { name: "Header 1" })).findByLabelText("Value");
    const second = await within(within(form).getByRole("group", { name: "Header 2" })).findByLabelText("Value");
    for (const field of [first, second]) {
      expect(field).toHaveAttribute("aria-invalid", "true");
      expect(field).toHaveAccessibleDescription(expect.stringContaining(again));
    }
    expect(first).toHaveFocus();
  });

  it("offers to allow the host of a source to confirm, and keeps the confirmation open", async () => {
    api({
      "GET /api/account/fetch-sources": () =>
        json(200, {
          path: "/Team/Sources/rates.md",
          url: "https://csv-test.example/fixed.csv",
          host: "csv-test.example",
          target: null,
          changedBy: "another user",
          byOther: true,
          site: null,
          problems: [],
          version: "v1",
          confirmed: false,
        }),
    });
    renderApp(`/settings/data-sources/web-fetching?confirm=${encodeURIComponent("/Team/Sources/rates.md")}`);
    const card = await screen.findByRole("region", { name: "Confirm a named source" });

    await userEvent.click(await within(card).findByRole("link", { name: "Allow csv-test.example" }));

    const form = await dialog("Add a site");
    expect(tokens(form)).toEqual(["csv-test.example"]);
    expect(screen.getByRole("region", { name: "Confirm a named source" })).toBeInTheDocument();
  });

  it("opens a site as custom headers when they aren't a single Bearer or Basic one", async () => {
    const eleven = { ...grafana, id: "s4", hosts: ["api.elevenlabs.io"], headers: [{ id: "h9", name: "xi-api-key", prefix: "", lastFour: "9b1c" }] };
    api({ "GET /api/account/fetch-sites": () => json(200, view({ sites: [eleven] })) });
    renderApp("/settings/data-sources/web-fetching");
    expect(await item("Grafana")).toHaveTextContent("xi-api-key …9b1c");
    await userEvent.click(within(await item("Grafana")).getByRole("button", { name: "Edit…" }));
    const form = await dialog("Edit Grafana");
    expect(within(form).getByLabelText("How it's sent")).toHaveValue("custom");
    const header = within(form).getByRole("group", { name: "Header 1" });
    expect(within(header).getByLabelText("Name")).toHaveValue("xi-api-key");
    expect(within(header).getByText("key ending in 9 b 1 c")).toBeInTheDocument();
    expect(within(header).getByRole("button", { name: "Replace the value of xi-api-key" })).toBeInTheDocument();
  });

  it("opens the form from a link with the host and path filled in, and saves nothing by itself", async () => {
    const fetch = api();
    renderApp("/settings/data-sources/web-fetching?add=evil.example%3A8443&path=%2Fd%2F");
    const form = await dialog("Add a site");
    expect(tokens(form)).toEqual(["evil.example:8443"]);
    expect(prefixes(form)).toHaveValue("/d/");
    expect(within(form).getByText("Limit to paths").closest("details")).toHaveAttribute("open");
    expect(fetch.mock.calls.every(([r]) => (r as Request).method === "GET")).toBe(true);
  });

  it("opens the form from a link followed while the page is already open", async () => {
    const fetch = api();
    const router = renderApp("/settings/data-sources/web-fetching");
    await item("Grafana");
    expect(screen.queryByRole("dialog", { name: "Add a site" })).not.toBeInTheDocument();
    await act(() => router.navigate("/settings/data-sources/web-fetching?add=late.example&path=%2Fv2%2F"));
    const form = await dialog("Add a site");
    expect(tokens(form)).toEqual(["late.example"]);
    expect(prefixes(form)).toHaveValue("/v2/");

    // Another link while the form is open fills it anew.
    await act(() => router.navigate("/settings/data-sources/web-fetching?add=later.example"));
    await waitFor(() => expect(tokens(screen.getByRole("dialog", { name: "Add a site" }))).toEqual(["later.example"]));
    expect(fetch.mock.calls.every(([r]) => (r as Request).method === "GET")).toBe(true);
  });

  it("ignores a link's values that don't parse", async () => {
    api();
    renderApp("/settings/data-sources/web-fetching?add=good.example&path=no-slash");
    const form = await dialog("Add a site");
    expect(tokens(form)).toEqual(["good.example"]);
    expect(prefixes(form)).toHaveValue("");
    cleanup();

    // A wildcard too: the server's links never carry one (audit 0.8.0, L8-16).
    for (const add of ["10.0.0.1", "evil.example/x", "*", "evil.example:99999", "a..b", "*.github.io", "*.co.uk"]) {
      api();
      renderApp(`/settings/data-sources/web-fetching?add=${encodeURIComponent(add)}&path=%2Fd%2F`);
      await item("Grafana");
      expect(screen.queryByRole("dialog", { name: "Add a site" })).not.toBeInTheDocument();
      cleanup();
    }
  });

  describe("allowing an app and its site in one window", () => {
    const keys = (mayFetch = false) => ({ "GET /api/keys": () => json(200, [{ id: "k1", name: "Claude Code", mayFetch }]) });
    const apps = (mayFetch = false) => ({ "GET /api/connections": () => json(200, [{ id: "c1", name: "Claude", mayFetch }]) });
    const writes = (fetch: ReturnType<typeof api>) =>
      fetch.mock.calls.map(([r]) => r as Request).filter((r) => r.method !== "GET").map((r) => `${r.method} ${new URL(r.url).pathname}`);

    it("adds the site and lets the app fetch with one Allow, saying the app reaches every site", async () => {
      const bodies: unknown[] = [];
      const fetch = api({
        ...keys(),
        "POST /api/account/fetch-sites": async (r) => {
          bodies.push(await r.json());
          return json(200, view());
        },
        "PUT /api/keys/k1/fetch": async (r) => {
          bodies.push(await r.json());
          return noContent();
        },
      });
      const router = renderApp("/settings/data-sources/web-fetching?app=key-k1&add=new.example&path=%2Fv2%2F");
      const form = await dialog("Let Claude Code fetch from new.example");
      expect(within(form).getByText(/Claude Code may not fetch from the web yet/)).toHaveTextContent("every site you let your agents fetch from");
      expect(tokens(form)).toEqual(["new.example"]);
      expect(prefixes(form)).toHaveValue("/v2/");
      await userEvent.type(within(form).getByLabelText("Key or token (optional)"), "secret_value_1234");
      await userEvent.click(within(form).getByRole("button", { name: "Allow" }));

      await waitFor(() => expect(screen.queryByRole("dialog", { name: /^Let / })).not.toBeInTheDocument());
      expect(writes(fetch)).toEqual(["POST /api/account/fetch-sites", "PUT /api/keys/k1/fetch"]);
      expect(bodies[1]).toEqual({ mayFetch: true });
      expect(router.state.location.search).toBe("");
    });

    it("asks only for the app where the site is already hers, and saves no site", async () => {
      const fetch = api({ ...apps(), "PUT /api/connections/c1/fetch": () => noContent() });
      renderApp("/settings/data-sources/web-fetching?app=app-c1&add=grafana.example.com&path=%2Fapi%2F");
      const form = await dialog("Let Claude fetch from grafana.example.com");
      expect(form).toHaveTextContent("Grafana is already among your sites; its key goes along.");
      await userEvent.click(within(form).getByRole("button", { name: "Allow" }));

      await waitFor(() => expect(screen.queryByRole("dialog", { name: /^Let / })).not.toBeInTheDocument());
      expect(writes(fetch)).toEqual(["PUT /api/connections/c1/fetch"]);
    });

    it("counts a wildcard site and any public site as hers", async () => {
      api(apps());
      renderApp("/settings/data-sources/web-fetching?app=app-c1&add=a.data.gv.at");
      expect(await dialog("Let Claude fetch from a.data.gv.at")).toHaveTextContent("*.data.gv.at is already among your sites, without a key.");
      cleanup();

      api({ ...apps(), "GET /api/account/fetch-sites": () => json(200, view({ anyHostOffered: true, anyHost: true })) });
      renderApp("/settings/data-sources/web-fetching?app=app-c1&add=open.example");
      expect(await dialog("Let Claude fetch from open.example")).toHaveTextContent("You let your agents fetch from any public site, so open.example needs no site of its own.");
    });

    it("says so when the app may already fetch and the site is hers", async () => {
      const fetch = api(apps(true));
      renderApp("/settings/data-sources/web-fetching?app=app-c1&add=grafana.example.com&path=%2Fapi%2F");
      const form = await dialog("Let Claude fetch from grafana.example.com");
      expect(within(form).getByRole("status")).toHaveTextContent("Claude may already fetch from grafana.example.com.");
      await userEvent.click(within(form).getByRole("button", { name: "Done" }));
      await waitFor(() => expect(screen.queryByRole("dialog", { name: /^Let / })).not.toBeInTheDocument());
      expect(writes(fetch)).toEqual([]);
    });

    it("keeps the site saved when allowing the app fails, and Allow again only asks for the app", async () => {
      let tries = 0;
      const fetch = api({
        ...keys(),
        "POST /api/account/fetch-sites": () => json(200, view()),
        "PUT /api/keys/k1/fetch": () => (++tries === 1 ? json(404, { error: "This key is gone." }) : noContent()),
      });
      renderApp("/settings/data-sources/web-fetching?app=key-k1&add=new.example");
      const form = await dialog("Let Claude Code fetch from new.example");
      await userEvent.click(within(form).getByRole("button", { name: "Allow" }));
      expect(await within(form).findByText("This key is gone.")).toBeInTheDocument();
      await userEvent.click(within(form).getByRole("button", { name: "Allow" }));

      await waitFor(() => expect(screen.queryByRole("dialog", { name: /^Let / })).not.toBeInTheDocument());
      expect(writes(fetch)).toEqual(["POST /api/account/fetch-sites", "PUT /api/keys/k1/fetch", "PUT /api/keys/k1/fetch"]);
    });

    it("opens the plain form for an app that isn't hers or doesn't parse", async () => {
      for (const app of ["key-zz", "nonsense"]) {
        api(keys());
        renderApp(`/settings/data-sources/web-fetching?app=${app}&add=new.example`);
        expect(await dialog("Add a site")).toBeInTheDocument();
        cleanup();
      }
    });
  });

  it("links to her apps' own fetches", async () => {
    api();
    renderApp("/settings/data-sources/web-fetching");
    expect(within(await section()).getByRole("link", { name: "Fetch log, all vaults" })).toHaveAttribute("href", "/fetches");
  });

  it("shows a source another user changed, with its host large, and confirms the version she saw", async () => {
    const confirmed: unknown[] = [];
    const source = {
      path: "/Team/Sources/rates.md",
      url: "https://grafana.example.com/api/rates?from={from}",
      host: "grafana.example.com",
      target: "/Team/Data/rates.csv",
      changedBy: "another user",
      byOther: true,
      site: {
        label: "Grafana",
        hosts: ["grafana.example.com"],
        prefixes: ["/api/"],
        headers: [{ id: "", name: "Authorization", prefix: "Bearer", lastFour: "3f2a" }],
        anyHost: false,
      },
      problems: [],
      version: "v1",
      confirmed: false,
    };
    api({
      "GET /api/account/fetch-sources": () => json(200, { ...source, confirmed: confirmed.length > 0 }),
      "POST /api/account/fetch-sources/confirm": async (r) => (confirmed.push(await r.json()), noContent()),
    });
    renderApp(`/settings/data-sources/web-fetching?confirm=${encodeURIComponent(source.path)}`);
    const card = await screen.findByRole("region", { name: "Confirm a named source" });
    expect(await within(card).findByText("grafana.example.com", { selector: "dd" })).toHaveClass("text-lg");
    expect(card).toHaveTextContent("another user last changed /Team/Sources/rates.md.");
    expect(card).toHaveTextContent("/Team/Data/rates.csv");
    expect(within(card).getByText("key ending in 3 f 2 a")).toBeInTheDocument();

    await userEvent.click(within(card).getByRole("button", { name: "Confirm" }));

    expect(await within(card).findByRole("status")).toHaveTextContent("Confirmed.");
    expect(confirmed).toEqual([{ path: "/Team/Sources/rates.md", version: "v1" }]);
  });

  it("shows the host the server reads, not one of its own reading of the URL", async () => {
    api({
      "GET /api/account/fetch-sources": () =>
        json(200, {
          path: "/Team/Sources/rates.md",
          url: "https://grafana.example.com@data.example/api/rates",
          host: null,
          target: null,
          changedBy: "another user",
          byOther: true,
          site: null,
          problems: [],
          version: "v1",
          confirmed: false,
        }),
    });
    renderApp(`/settings/data-sources/web-fetching?confirm=${encodeURIComponent("/Team/Sources/rates.md")}`);
    const card = await screen.findByRole("region", { name: "Confirm a named source" });

    expect(await within(card).findByText("no valid URL", { selector: "dd" })).toHaveClass("text-lg");
    expect(within(card).queryByText(/^grafana\.example\.com/, { selector: "dd.text-lg" })).toBeNull();
    // Nothing is fetched from such a URL: no site to allow, nothing to confirm.
    expect(within(card).getByText("Nothing: this URL can't be fetched.", { selector: "dd" })).toBeInTheDocument();
    expect(within(card).queryByRole("link", { name: /^Allow / })).toBeNull();
    expect(within(card).queryByRole("button", { name: "Confirm" })).toBeNull();
  });

  it("asks once before removing a site, keeping focus on the question and back", async () => {
    let removed = 0;
    api({
      "GET /api/account/fetch-sites": () => json(200, view(removed > 0 ? { sites: [data, quiet] } : {})),
      "DELETE /api/account/fetch-sites/s1": () => (removed++, noContent()),
    });
    renderApp("/settings/data-sources/web-fetching");
    await userEvent.click(within(await item("Grafana")).getByRole("button", { name: "Remove Grafana" }));
    let ask = await screen.findByRole("group", { name: "Remove Grafana?" });
    expect(ask).toHaveTextContent("Agents can no longer fetch from grafana.example.com. The stored key is deleted. Named sources that use it point to this page again.");
    expect(within(ask).getByRole("button", { name: "Cancel" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(within(await item("Grafana")).getByRole("button", { name: "Remove Grafana" })).toHaveFocus();

    await userEvent.keyboard("{Enter}");
    ask = await screen.findByRole("group", { name: "Remove Grafana?" });
    await userEvent.click(within(ask).getByRole("button", { name: "Remove Grafana" }));
    await waitFor(() => expect(removed).toBe(1));
    await waitFor(() => expect(screen.getByRole("button", { name: "Add a site…" })).toHaveFocus());
    expect(screen.queryByRole("listitem", { name: "Grafana" })).not.toBeInTheDocument();
  });

  it("gives focus back to what opened the form when it closes", async () => {
    api({ "POST /api/account/fetch-sites": () => json(201, quiet) });
    renderApp("/settings/data-sources/web-fetching");
    await userEvent.click(within(await item("Grafana")).getByRole("button", { name: "Edit…" }));
    let form = await dialog("Edit Grafana");
    await userEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    expect(within(await item("Grafana")).getByRole("button", { name: "Edit…" })).toHaveFocus();
    // Escape closes it too.
    await userEvent.click(within(await item("Grafana")).getByRole("button", { name: "Edit…" }));
    await dialog("Edit Grafana");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Edit Grafana" })).not.toBeInTheDocument());
    expect(screen.getByRole("dialog", { name: "Settings" })).toBeInTheDocument();
    expect(within(await item("Grafana")).getByRole("button", { name: "Edit…" })).toHaveFocus();

    await userEvent.click(within(await section()).getByRole("button", { name: "Add a site…" }));
    form = await dialog("Add a site");
    await userEvent.type(within(form).getByLabelText("Hosts"), "quiet.example");
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Add a site…" })).toHaveFocus());
  });

  it("shows a refused host or prefix on its field, anything else below the form", async () => {
    const host =
      "'10.0.0.1' isn't a host this can fetch from: a name such as grafana.example.com, or *.example.com for its subdomains, optionally with :port; no address, no path.";
    const prefix = "That isn't a path prefix: it starts with /, such as /api/v1/, without spaces, ? or #.";
    const label = "A label is at most 200 characters.";
    const answers = [
      { error: host, code: "hosts" },
      { error: prefix, code: "prefixes" },
      // A sentence that reads like a field's is still no field's without its code.
      { error: label + " Not a path prefix." },
    ];
    api({ "POST /api/account/fetch-sites": () => json(400, answers.shift()) });
    renderApp("/settings/data-sources/web-fetching");
    await userEvent.click(await within(await section()).findByRole("button", { name: "Add a site…" }));
    const form = await dialog("Add a site");
    const hosts = within(form).getByLabelText("Hosts");
    const paths = prefixes(form);
    await userEvent.type(hosts, "10.0.0.1");
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(hosts).toHaveAttribute("aria-invalid", "true"));
    expect(hosts).toHaveAccessibleDescription(expect.stringContaining(host));
    expect(hosts).toHaveFocus();
    expect(paths).not.toHaveAttribute("aria-invalid");

    await userEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(paths).toHaveAttribute("aria-invalid", "true"));
    expect(paths).toHaveAccessibleDescription(expect.stringContaining(prefix));
    // The closed disclosure opens for the field it is about.
    expect(within(form).getByText("Limit to paths").closest("details")).toHaveAttribute("open");
    expect(paths).toHaveFocus();
    expect(hosts).not.toHaveAttribute("aria-invalid");

    await userEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText(label + " Not a path prefix.")).toBeInTheDocument();
    expect(hosts).not.toHaveAttribute("aria-invalid");
    expect(paths).not.toHaveAttribute("aria-invalid");
  });

  it("offers any public site only where the server does", async () => {
    const bodies: unknown[] = [];
    api({
      "GET /api/account/fetch-sites": () => json(200, view({ anyHostOffered: true })),
      "PUT /api/account/fetch-sites/any-host": async (r) => (bodies.push(await r.json()), json(200, view({ anyHostOffered: true, anyHost: true }))),
    });
    renderApp("/settings/data-sources/web-fetching");
    const any = await within(await section()).findByRole("switch", { name: "Let my agents fetch from any public site (without a key)" });
    expect(any).not.toBeChecked();
    expect(any).toHaveAccessibleDescription("This trusts every public site with whatever an agent of yours puts into a URL.");
    await userEvent.click(any);
    await waitFor(() => expect(bodies).toEqual([{ on: true }]));
    await waitFor(() => expect(any).toBeChecked());
    cleanup();

    api();
    renderApp("/settings/data-sources/web-fetching");
    await item("Grafana");
    expect(screen.queryByRole("switch", { name: /any public site/ })).not.toBeInTheDocument();
  });

  it("says when the saved sites can't be opened on this server any more", async () => {
    api({ "GET /api/account/fetch-sites": () => json(200, view({ sites: [], unopenable: true })) });
    renderApp("/settings/data-sources/web-fetching");
    expect(await within(await section()).findByText("Your saved sites can't be opened on this server any more; add them again.")).toBeInTheDocument();
    expect(await within(await section()).findByRole("button", { name: "Add a site…" })).toBeInTheDocument();
  });
});
