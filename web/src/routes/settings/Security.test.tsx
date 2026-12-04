// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient } from "@tanstack/react-query";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { useDiscreet } from "../../discreet/state";
import { useEditor } from "../../state/editor";
import { useSession } from "../../state/session";
import { fakeApi, json, navigateAway, noContent, renderApp, user } from "../../test/app";

const contact = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("../../offline/mode", async (original) => ({ ...(await original<typeof import("../../offline/mode")>()), contact }));

const recoveryKey = "WXYZ-2345-6789-ABCD";

const credentials = { passwordChangedAt: "2026-03-14T10:00:00Z", recoveryKeyMadeAt: "2026-05-02T09:00:00Z" };
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
const sessions = [
  { id: "s1", device: "Firefox on Linux", lastActiveAt: minutesAgo(1), current: true },
  { id: "s2", device: "Safari on iOS", lastActiveAt: minutesAgo(3 * 24 * 60), current: false },
  { id: "s3", device: null, lastActiveAt: minutesAgo(90), current: false },
];

function api(overrides: Record<string, (r: Request) => Response | Promise<Response>> = {}) {
  return fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [{ name: "Work", notes: 3 }, { name: "Diary", notes: 1 }]),
    "GET /api/account/preferences": () => json(200, { askPasswordForDownloads: true }),
    "GET /api/vault-events": () => json(200, []),
    "GET /api/account/storage": () => json(200, { used: 4096, limit: null }),
    "GET /api/account/calendar": () => json(200, { zone: "Europe/Vienna", serverZone: "Europe/Vienna" }),
    "GET /api/account/credentials": () => json(200, credentials),
    "GET /api/sessions": () => json(200, sessions),
    ...overrides,
  });
}

const row = (name: string) => screen.findByRole("group", { name });

beforeEach(() => {
  localStorage.clear();
  delete document.documentElement.dataset.scheme;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useSession.getState().reset();
  useEditor.getState().reset();
});

/** Opens Change password… and fills both passwords in. */
async function changePassword() {
  await userEvent.click(within(await row("Password")).getByRole("button", { name: "Change password…" }));
  const dialog = screen.getByRole("dialog", { name: "Change password" });
  await userEvent.type(within(dialog).getByLabelText("Current password"), "old password here");
  await userEvent.type(within(dialog).getByLabelText("New password"), "a much longer new one");
  return dialog;
}

async function storeTheKey(where: HTMLElement) {
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
  await userEvent.click(within(where).getByRole("button", { name: "Copy" }));
  await userEvent.click(within(where).getByLabelText(/I have stored my recovery key/));
  await userEvent.click(within(where).getByRole("button", { name: "Continue" }));
}

describe("Settings, Account › Sign-in", () => {
  it("shows the password as a row with its last change, Passkeys as later, and no password field on the page", async () => {
    api();
    renderApp("/settings/account/sign-in");
    const password = await row("Password");
    expect(await within(password).findByText("Last changed 14 Mar 2026")).toBeInTheDocument();
    expect(within(password).getByRole("button", { name: "Change password…" })).toBeInTheDocument();
    const passkeys = await row("Passkeys");
    expect(passkeys).toHaveTextContent("Later");
    expect(within(passkeys).queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Current password")).not.toBeInTheDocument();
  });

  it("asks why first: a routine change revokes nothing and re-encrypts nothing", async () => {
    const bodies: unknown[] = [];
    api({ "POST /api/password": async (r) => (bodies.push(await r.json()), json(200, { signedOut: true })) });
    const router = renderApp("/settings/account/sign-in");
    const dialog = await changePassword();
    expect(within(dialog).getByRole("radio", { name: "Routine change" })).toBeChecked();
    expect(within(dialog).getByRole("checkbox", { name: "Revoke all API keys and WebDAV shares, disconnect apps" })).not.toBeChecked();
    expect(within(dialog).getByRole("checkbox", { name: "Re-encrypt all my vaults" })).not.toBeChecked();
    expect(dialog).toHaveTextContent("Every session ends, this one too; an offline copy on another device opens with the old password until that device signs in again");
    const button = within(dialog).getByRole("button", { name: "Change password" });
    expect(button).toHaveClass("bg-accent");
    await userEvent.click(button);

    await waitFor(() => expect(router.state.location.pathname).toBe("/signin"));
    expect(bodies).toEqual([{ oldPassword: "old password here", newPassword: "a much longer new one", revokeApiKeys: false }]);
    expect(await screen.findByRole("status")).toHaveTextContent("Your password is changed");
  });

  it("I think it leaked ticks both, turns the button red, re-encrypts first and shows the new key, then changes the password", async () => {
    const calls: [string, unknown][] = [];
    api({
      "POST /api/account/reencrypt": async (r) => (calls.push(["reencrypt", await r.json()]), json(200, { recoveryKey })),
      "POST /api/password": async (r) => (calls.push(["password", await r.json()]), json(200, { signedOut: true })),
    });
    const router = renderApp("/settings/account/sign-in");
    const dialog = await changePassword();
    await userEvent.click(within(dialog).getByRole("radio", { name: "I think it leaked" }));
    expect(within(dialog).getByRole("checkbox", { name: "Revoke all API keys and WebDAV shares, disconnect apps" })).toBeChecked();
    expect(within(dialog).getByRole("checkbox", { name: "Re-encrypt all my vaults" })).toBeChecked();
    const button = within(dialog).getByRole("button", { name: "Change password and cut off access" });
    expect(button).toHaveClass("bg-danger-solid");
    await userEvent.click(button);

    const reveal = await screen.findByRole("dialog", { name: "Your vaults have new keys" });
    expect(within(reveal).getByText(recoveryKey)).toBeInTheDocument();
    expect(calls).toEqual([["reencrypt", { password: "old password here" }]]);
    // Esc doesn't drop a key shown once.
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("dialog", { name: "Your vaults have new keys" })).toBeInTheDocument();
    await storeTheKey(reveal);

    await waitFor(() => expect(router.state.location.pathname).toBe("/signin"));
    expect(calls).toEqual([
      ["reencrypt", { password: "old password here" }],
      ["password", { oldPassword: "old password here", newPassword: "a much longer new one", revokeApiKeys: true }],
    ]);
  });

  it("keeps the boxes editable after the choice", async () => {
    const calls: string[] = [];
    const bodies: unknown[] = [];
    api({
      "POST /api/account/reencrypt": () => (calls.push("reencrypt"), json(200, { recoveryKey })),
      "POST /api/password": async (r) => (calls.push("password"), bodies.push(await r.json()), json(200, { signedOut: true })),
    });
    const router = renderApp("/settings/account/sign-in");
    const dialog = await changePassword();
    await userEvent.click(within(dialog).getByRole("radio", { name: "I think it leaked" }));
    await userEvent.click(within(dialog).getByRole("checkbox", { name: "Re-encrypt all my vaults" }));
    // Revoking still cuts access off: the button still says so.
    await userEvent.click(within(dialog).getByRole("button", { name: "Change password and cut off access" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/signin"));
    expect(calls).toEqual(["password"]);
    expect(bodies).toEqual([{ oldPassword: "old password here", newPassword: "a much longer new one", revokeApiKeys: true }]);
  });

  it("re-encrypts only once when the password change after it is refused", async () => {
    const calls: string[] = [];
    let refuse = true;
    api({
      "POST /api/account/reencrypt": () => (calls.push("reencrypt"), json(200, { recoveryKey })),
      "POST /api/password": () => (calls.push("password"), refuse ? json(400, { error: "This password is too common." }) : json(200, { signedOut: true })),
    });
    const router = renderApp("/settings/account/sign-in");
    let dialog = await changePassword();
    await userEvent.click(within(dialog).getByRole("radio", { name: "I think it leaked" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Change password and cut off access" }));
    await storeTheKey(await screen.findByRole("dialog", { name: "Your vaults have new keys" }));

    dialog = await screen.findByRole("dialog", { name: "Change password" });
    expect(await within(dialog).findByText("This password is too common.")).toBeInTheDocument();
    const rekey = within(dialog).getByRole("checkbox", { name: "Re-encrypt all my vaults" });
    expect(rekey).toBeChecked();
    expect(rekey).toBeDisabled();
    refuse = false;
    await userEvent.click(within(dialog).getByRole("button", { name: "Change password and cut off access" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/signin"));
    expect(calls).toEqual(["reencrypt", "password", "password"]);
  });

  it("shows the server's sentence when the password change is refused", async () => {
    api({ "POST /api/password": () => json(400, { error: "The current password is wrong." }) });
    renderApp("/settings/account/sign-in");
    const dialog = await changePassword();
    await userEvent.click(within(dialog).getByRole("button", { name: "Change password" }));
    expect(await within(dialog).findByText("The current password is wrong.")).toBeInTheDocument();
  });

  it("lists the sessions by device, marks this one and signs out another", async () => {
    let listed = sessions;
    const ended: string[] = [];
    api({
      "GET /api/sessions": () => json(200, listed),
      "POST /api/sessions/s2/end": () => (ended.push("s2"), (listed = listed.filter((s) => s.id !== "s2")), noContent()),
    });
    renderApp("/settings/account/sign-in");
    const list = await screen.findByRole("region", { name: "Sessions" });
    const mine = await within(list).findByRole("listitem", { name: "Firefox on Linux" });
    expect(mine).toHaveTextContent("This device");
    expect(mine).toHaveTextContent("active now");
    expect(within(mine).queryByRole("button", { name: "Sign out" })).not.toBeInTheDocument();
    expect(within(list).getByRole("listitem", { name: "A browser" })).toHaveTextContent("last active 2 hours ago");
    const phone = within(list).getByRole("listitem", { name: "Safari on iOS" });
    expect(phone).toHaveTextContent("last active 3 days ago");
    expect(phone).not.toHaveTextContent("This device");

    await userEvent.click(within(phone).getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(within(list).queryByRole("listitem", { name: "Safari on iOS" })).not.toBeInTheDocument());
    expect(ended).toEqual(["s2"]);
  });

  it("Sign out all others… asks first, names how many, and says the copies stay", async () => {
    let ended = 0;
    api({ "POST /api/sessions/end-others": () => (ended++, noContent()) });
    renderApp("/settings/account/sign-in");
    const list = await screen.findByRole("region", { name: "Sessions" });
    await userEvent.click(await within(list).findByRole("button", { name: "Sign out all others…" }));
    const dialog = screen.getByRole("alertdialog", { name: "Sign out every other session?" });
    expect(dialog).toHaveTextContent("each device's offline copy");
    expect(ended).toBe(0);
    await userEvent.click(within(dialog).getByRole("button", { name: "Sign out 2 sessions" }));
    expect(await screen.findByText(/Every other session has ended\./)).toHaveTextContent(
      "Every other device's offline copy stays until you remove it in Settings, This device.",
    );
    expect(ended).toBe(1);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("offers no Sign out all others… while this is the only session", async () => {
    api({ "GET /api/sessions": () => json(200, [sessions[0]]) });
    renderApp("/settings/account/sign-in");
    const list = await screen.findByRole("region", { name: "Sessions" });
    await within(list).findByRole("listitem", { name: "Firefox on Linux" });
    expect(within(list).queryByRole("button", { name: "Sign out all others…" })).not.toBeInTheDocument();
  });
});

describe("Settings, Account › Keys", () => {
  it("makes a new recovery key in a dialog with the current password and shows it once", async () => {
    const bodies: unknown[] = [];
    api({ "POST /api/recovery-key": async (r) => (bodies.push(await r.json()), json(200, { recoveryKey })) });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const router = renderApp("/settings/account/keys", queryClient);
    const part = await row("Recovery key");
    expect(await within(part).findByText("Made 2 May 2026. A new one replaces it at once.")).toBeInTheDocument();
    await userEvent.click(within(part).getByRole("button", { name: "Make a new one…" }));
    const dialog = screen.getByRole("dialog", { name: "Make a new recovery key" });
    expect(dialog).toHaveTextContent(/old one stops working at once/);
    await userEvent.type(within(dialog).getByLabelText("Current password"), "my password");
    await userEvent.click(within(dialog).getByRole("button", { name: "Make a new one" }));

    const reveal = await screen.findByRole("dialog", { name: "Your new recovery key" });
    expect(within(reveal).getByText(recoveryKey)).toBeInTheDocument();
    expect(bodies).toEqual([{ currentPassword: "my password" }]);
    await storeTheKey(reveal);

    expect(screen.queryByText(recoveryKey)).not.toBeInTheDocument();
    expect(within(part).getByText(/Your new recovery key is in place/)).toBeInTheDocument();
    expect(router.state.location.pathname + router.state.location.search + router.state.location.hash).toBe("/settings/account/keys");
    expect(JSON.stringify({ ...localStorage })).not.toContain(recoveryKey);
    await waitFor(() => expect(JSON.stringify(queryClient.getMutationCache().getAll().map((m) => m.state.data))).not.toContain(recoveryKey));
  });

  it("asks once before leaving with the new recovery key unsaved", async () => {
    api({ "POST /api/recovery-key": () => json(200, { recoveryKey }) });
    const router = renderApp("/settings/account/keys");
    await userEvent.click(within(await row("Recovery key")).getByRole("button", { name: "Make a new one…" }));
    const dialog = screen.getByRole("dialog", { name: "Make a new recovery key" });
    await userEvent.type(within(dialog).getByLabelText("Current password"), "my password");
    await userEvent.click(within(dialog).getByRole("button", { name: "Make a new one" }));
    await screen.findByText(recoveryKey);

    await navigateAway(router, "/settings/access/keys");
    expect(screen.getByRole("alertdialog")).toHaveTextContent("You haven't saved your recovery key");
    expect(router.state.location.pathname).toBe("/settings/account/keys");
  });

  it("re-encrypting every vault is a red outline row that points to a vault's page for one", async () => {
    api();
    renderApp("/settings/account/keys");
    const part = await row("Re-encrypt all my vaults");
    expect(part).toHaveClass("border-danger/60");
    expect(part).toHaveTextContent("One vault only: its page › Danger.");
    expect(within(part).getByRole("link", { name: "its page" })).toHaveAttribute("href", "/settings/vaults");
    expect(within(part).getByRole("button", { name: "Re-encrypt…" })).toHaveClass("text-danger");
  });

  async function reencrypt(password: string) {
    await userEvent.click(within(await row("Re-encrypt all my vaults")).getByRole("button", { name: "Re-encrypt…" }));
    const dialog = screen.getByRole("alertdialog", { name: "Re-encrypt all my vaults?" });
    expect(dialog).toHaveTextContent("If you think your password leaked, change it too.");
    await userEvent.type(within(dialog).getByLabelText("Current password"), password);
    await userEvent.click(within(dialog).getByRole("button", { name: "Re-encrypt all my vaults" }));
    return dialog;
  }

  it("re-encrypting shows the new recovery key once and makes contact", async () => {
    contact.mockClear();
    const bodies: unknown[] = [];
    api({ "POST /api/account/reencrypt": async (r) => (bodies.push(await r.json()), json(200, { recoveryKey })) });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidated = vi.spyOn(queryClient, "invalidateQueries");
    renderApp("/settings/account/keys", queryClient);
    await reencrypt("my password");

    const reveal = await screen.findByRole("dialog", { name: "Your vaults have new keys" });
    expect(within(reveal).getByText(recoveryKey)).toBeInTheDocument();
    expect(bodies).toEqual([{ password: "my password" }]);
    // The copy on this device learns at once that its slot went, while it is online and has nothing waiting.
    expect(contact).toHaveBeenCalledTimes(1);
    await storeTheKey(reveal);

    expect(screen.queryByText(recoveryKey)).not.toBeInTheDocument();
    expect(within(await row("Re-encrypt all my vaults")).getByRole("status")).toHaveTextContent("Your vaults are being re-encrypted");
    expect(bodies).toHaveLength(1);
    // The shares were revoked with the keys: the WebDAV tab must not show them as live.
    expect(invalidated).toHaveBeenCalledWith({ queryKey: ["dav-shares"] });
    expect(JSON.stringify({ ...localStorage })).not.toContain(recoveryKey);
    await waitFor(() => expect(JSON.stringify(queryClient.getMutationCache().getAll().map((m) => m.state.data))).not.toContain(recoveryKey));
    expect(JSON.stringify(queryClient.getQueryCache().getAll().map((q) => q.state.data))).not.toContain(recoveryKey);
  });

  it("shows the server's sentence when re-encrypting is refused, and nothing of it going through", async () => {
    contact.mockClear();
    api({ "POST /api/account/reencrypt": () => json(400, { error: "The password is wrong." }) });
    renderApp("/settings/account/keys");
    const dialog = await reencrypt("wrong");
    expect(await within(dialog).findByText("The password is wrong.")).toBeInTheDocument();
    expect(dialog).not.toHaveTextContent(/may have gone through/);
    expect(contact).not.toHaveBeenCalled();
  });

  it("says a re-encryption may have gone through when its answer is lost, and to make a new recovery key", async () => {
    api({ "POST /api/account/reencrypt": () => json(502, {}) });
    renderApp("/settings/account/keys");
    const dialog = await reencrypt("my password");
    expect(await within(dialog).findByText(/may have gone through even so/)).toHaveTextContent("make a new recovery key under Keys");
  });
});

describe("Settings, Account › Privacy: discreet vaults", () => {
  const discreetVaults = [
    { name: "Work", notes: 3, kind: "notes", discreet: false },
    { name: "Tagebuch", notes: 1, kind: "notes", discreet: true },
    { name: "Skills", notes: 2, kind: "skills", discreet: false },
  ];
  const session = (revealed: boolean) => () => json(200, { user, previousSignInAt: null, discreet: { revealed, until: null } });

  afterEach(() => useDiscreet.getState().reset());

  it("looks the same for everyone while hidden: Set or change PIN, no switches", async () => {
    // Whatever the server holds, the hidden session's answers are the same: so is the section.
    const texts: string[] = [];
    for (const vaults of [[{ name: "Work", notes: 3 }], [{ name: "Work", notes: 3 }, { name: "Garten", notes: 1 }]]) {
      api({ "GET /api/session": session(false), "GET /api/vaults": () => json(200, vaults) });
      renderApp("/settings/account/privacy");
      const region = await row("Discreet vaults");
      // The vault list behind the window is in: the switches would be there by now.
      await screen.findByRole("row", { name: "Work" });
      expect(within(region).getByRole("button", { name: "Set or change PIN…" })).toBeInTheDocument();
      expect(within(region).queryAllByRole("switch")).toEqual([]);
      texts.push(region.textContent ?? "");
      cleanup();
    }
    expect(texts[0]).toBe(texts[1]);
    expect(texts[0]).not.toContain("Garten");
  });

  it("has an id to link to", async () => {
    api({ "GET /api/session": session(false) });
    renderApp("/settings/account/privacy");
    expect(await row("Discreet vaults")).toHaveAttribute("id", "discreet-vaults");
  });

  it("is scrolled to when a link leads there", async () => {
    const scrolled: Element[] = [];
    // jsdom has no scrollIntoView.
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
    onTestFinished(() => void delete (Element.prototype as Partial<Element>).scrollIntoView);
    api({ "GET /api/session": session(false) });
    renderApp("/settings/account/privacy#discreet-vaults");
    const region = await row("Discreet vaults");
    await waitFor(() => expect(scrolled.some((e) => e.contains(region))).toBe(true));
  });

  it("comes before the downloads", async () => {
    api({ "GET /api/session": session(false) });
    renderApp("/settings/account/privacy");
    await row("Discreet vaults");
    const names = screen.getAllByRole("group").map((r) => r.getAttribute("aria-labelledby") && document.getElementById(r.getAttribute("aria-labelledby")!)?.textContent);
    expect(names.indexOf("Discreet vaults")).toBe(names.indexOf("Ask for my password before downloading several files") - 1);
  });

  it("while shown, has a Discreet switch per vault, none for Skills, and marks one", async () => {
    const marks: unknown[] = [];
    api({
      "GET /api/session": session(true),
      "GET /api/vaults": () => json(200, discreetVaults),
      "PUT /api/account/discreet/vaults/Work": async (r) => (marks.push(await r.json()), noContent()),
    });
    renderApp("/settings/account/privacy");
    const region = await row("Discreet vaults");
    const switches = await within(region).findAllByRole("switch");
    expect(switches.map((s) => s.getAttribute("aria-label"))).toEqual(["Discreet: Work", "Discreet: Tagebuch"]);
    expect(within(region).getByRole("switch", { name: "Discreet: Tagebuch" })).toBeChecked();
    expect(within(region).getByRole("switch", { name: "Discreet: Work" })).not.toBeChecked();
    await userEvent.click(within(region).getByRole("switch", { name: "Discreet: Work" }));
    await waitFor(() => expect(marks).toEqual([{ discreet: true }]));
  });

  it("sets the PIN with the current password, and says so the same way every time", async () => {
    const bodies: unknown[] = [];
    api({ "GET /api/session": session(false), "POST /api/account/discreet/pin": async (r) => (bodies.push(await r.json()), noContent()) });
    renderApp("/settings/account/privacy");
    const region = await row("Discreet vaults");
    await userEvent.click(within(region).getByRole("button", { name: "Set or change PIN…" }));
    const dialog = screen.getByRole("dialog", { name: "Set or change PIN" });
    const pin = within(dialog).getByLabelText("New PIN");
    // Masked, but no password field: a password manager would offer to store the PIN as the account's password.
    for (const field of [pin, within(dialog).getByLabelText("New PIN again")]) {
      expect(field).toHaveAttribute("type", "text");
      expect(field).toHaveClass("k-pin");
      expect(field).toHaveAttribute("inputmode", "numeric");
      expect(field).toHaveAttribute("autocomplete", "one-time-code");
    }
    expect(pin).toHaveAccessibleDescription("4 to 6 digits");
    await userEvent.type(within(dialog).getByLabelText("Current password"), "my password");
    await userEvent.type(pin, "4711");
    await userEvent.type(within(dialog).getByLabelText("New PIN again"), "4712");
    const passwords = [...dialog.querySelectorAll<HTMLInputElement>('input[type="password"]')];
    expect(passwords.map((p) => p.value)).toEqual(["my password"]);
    await userEvent.click(within(dialog).getByRole("button", { name: "Set PIN" }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent("The two PINs differ.");
    expect(within(dialog).getByLabelText("New PIN again")).toHaveAttribute("aria-invalid", "true");
    expect(bodies).toEqual([]);
    await userEvent.clear(within(dialog).getByLabelText("New PIN again"));
    await userEvent.type(within(dialog).getByLabelText("New PIN again"), "4711");
    expect(within(dialog).getByLabelText("New PIN again")).not.toHaveAttribute("aria-invalid", "true");
    await userEvent.click(within(dialog).getByRole("button", { name: "Set PIN" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Set or change PIN" })).not.toBeInTheDocument());
    expect(bodies).toEqual([{ password: "my password", pin: "4711" }]);
    expect(within(region).getByRole("status")).toHaveTextContent("The PIN is set.");
  });

  it("shows the server's sentence for a wrong password", async () => {
    api({ "GET /api/session": session(false), "POST /api/account/discreet/pin": () => json(400, { error: "The password is wrong." }) });
    renderApp("/settings/account/privacy");
    const region = await row("Discreet vaults");
    await userEvent.click(within(region).getByRole("button", { name: "Set or change PIN…" }));
    const dialog = screen.getByRole("dialog", { name: "Set or change PIN" });
    await userEvent.type(within(dialog).getByLabelText("Current password"), "wrong");
    await userEvent.type(within(dialog).getByLabelText("New PIN"), "4711");
    await userEvent.type(within(dialog).getByLabelText("New PIN again"), "4711");
    await userEvent.click(within(dialog).getByRole("button", { name: "Set PIN" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("The password is wrong.");
    // Another password: the old answer goes.
    await userEvent.type(within(dialog).getByLabelText("Current password"), "!");
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("Settings, Account › Privacy: downloads", () => {
  it("asks for the password before downloads of several files go without it", async () => {
    const bodies: unknown[] = [];
    api({
      "PUT /api/account/preferences": async (r) => {
        const body = (await r.json()) as { askPasswordForDownloads: boolean; password?: string };
        bodies.push(body);
        if (body.password === "wrong") return json(400, { error: "The password is wrong." });
        return json(200, { askPasswordForDownloads: body.askPasswordForDownloads });
      },
    });
    renderApp("/settings/account/privacy");
    const downloads = await row("Ask for my password before downloading several files");
    const box = within(downloads).getByRole("switch", { name: "Ask for my password before downloading several files" });
    await waitFor(() => expect(box).toBeChecked());

    await userEvent.click(box);
    let dialog = await screen.findByRole("alertdialog", { name: "Download several files without the password?" });
    // Nothing changes before the password is given.
    expect(box).toBeChecked();
    expect(bodies).toEqual([]);
    await userEvent.type(within(dialog).getByLabelText("Your password"), "wrong");
    await userEvent.click(within(dialog).getByRole("button", { name: "Turn off" }));
    expect(await within(dialog).findByText("The password is wrong.")).toBeInTheDocument();
    expect(box).toBeChecked();

    // Cancelled: it stays on.
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(box).toBeChecked();

    await userEvent.click(box);
    dialog = await screen.findByRole("alertdialog", { name: "Download several files without the password?" });
    expect(within(dialog).getByLabelText("Your password")).toHaveValue("");
    await userEvent.type(within(dialog).getByLabelText("Your password"), "secret");
    await userEvent.click(within(dialog).getByRole("button", { name: "Turn off" }));
    await waitFor(() => expect(box).not.toBeChecked());
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(bodies.at(-1)).toEqual({ askPasswordForDownloads: false, password: "secret" });

    // Back on needs no password.
    await userEvent.click(box);
    await waitFor(() => expect(box).toBeChecked());
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(bodies.at(-1)).toEqual({ askPasswordForDownloads: true });
  });
});
