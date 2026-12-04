// SPDX-License-Identifier: AGPL-3.0-or-later
import "fake-indexeddb/auto";
import { QueryClient } from "@tanstack/react-query";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { useOfflineCopy } from "../../offline/copy";
import { lockCopy, useOfflineMode, wipeCopy } from "../../offline/mode";
import { turnOff } from "../../offline/turnOn";
import { useEditor } from "../../state/editor";
import { useSession } from "../../state/session";
import { fakeApi, json, noContent, renderApp, user } from "../../test/app";

const key = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
const work = { id: "v-work", name: "Work", notes: 3, canWrite: true, discreet: false, pending: false };
const diary = { id: "v-diary", name: "Diary", notes: 1, canWrite: true, discreet: true, pending: false };
const thisDevice = { id: "s1", label: "Firefox on Linux", createdAt: "2026-11-20T10:00:00Z", contactAt: null, waiting: 0, current: true };
const phone = { id: "s2", label: "Safari on iOS", createdAt: "2026-11-01T10:00:00Z", contactAt: "2026-11-19T10:00:00Z", waiting: 2, current: false };

/** The app's fake API, also for the store's requests, which fetch with a URL and options rather than a Request. */
function api(overrides: Record<string, (r: Request) => Response | Promise<Response>> = {}) {
  const fake = fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [work, diary]),
    "GET /api/account/preferences": () => json(200, { askPasswordForDownloads: true }),
    "GET /api/account/credentials": () => json(200, { passwordChangedAt: null, recoveryKeyMadeAt: null }),
    "GET /api/vault-events": () => json(200, []),
    "GET /api/account/storage": () => json(200, { used: 4096, limit: null }),
    "GET /api/account/calendar": () => json(200, { zone: "Europe/Vienna", serverZone: "Europe/Vienna" }),
    "GET /api/account/mirror-slots": () => json(200, [thisDevice, phone]),
    "POST /api/session/confirm": () => noContent(),
    "POST /api/account/mirror-slots": () => json(201, { id: "s1", token: "tok", key, vaults: [{ id: work.id, tag: "t", canWrite: true, pending: false }] }),
    "POST /api/account/mirror-slots/contact": () => json(200, { id: "s1", key, vaults: [{ id: work.id, tag: "t", canWrite: true, pending: false }] }),
    "DELETE /api/account/mirror-slots/*": () => noContent(),
    "PUT /api/account/mirror-slots/*": () => noContent(),
    ...overrides,
  });
  vi.stubGlobal("fetch", (input: Request | string, init?: RequestInit) =>
    fake(typeof input === "string" ? new Request(new URL(input, window.location.origin), init) : input));
  return fake;
}

const calls = (fake: ReturnType<typeof fakeApi>, key: string) =>
  fake.mock.calls.map(([r]) => r as Request).filter((r) => `${r.method} ${new URL(r.url).pathname}` === key);

// jsdom has no Web Locks: one tab, so a lock is only a queue.
let tail: Promise<unknown> = Promise.resolve();
const locks = {
  request: (_name: string, ...rest: unknown[]) => {
    const fn = rest[rest.length - 1] as () => Promise<unknown>;
    const run = tail.then(fn, fn);
    tail = run.catch(() => {});
    return run;
  },
};

beforeEach(() => {
  localStorage.clear();
  Object.defineProperty(navigator, "locks", { value: locks, configurable: true });
});

afterEach(async () => {
  const header = useOfflineCopy.getState().header;
  if (header) await turnOff(header);
  cleanup();
  useOfflineMode.setState({ offline: false });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useSession.getState().reset();
  useEditor.getState().reset();
});

async function turnedOn(overrides: Parameters<typeof api>[0] = {}, queryClient?: QueryClient, onRouter?: (router: ReturnType<typeof renderApp>) => void) {
  const fake = api(overrides);
  const router = renderApp("/settings/this-device/offline", queryClient);
  onRouter?.(router);
  await userEvent.click(await screen.findByRole("switch", { name: "Keep my notes on this device" }));
  const dialog = screen.getByRole("alertdialog", { name: "Keep your notes on this device" });
  await userEvent.type(within(dialog).getByLabelText("Your password"), "correct horse");
  await userEvent.click(within(dialog).getByRole("button", { name: "Keep them here" }));
  await screen.findByRole("switch", { name: "Keep new vaults on this device" }, { timeout: 10_000 });
  return fake;
}

/** The Devices tab's list, the tab opened first where another is shown. */
async function devices() {
  if (!screen.queryByRole("region", { name: "Devices with a copy" })) await userEvent.click(await screen.findByRole("tab", { name: "Devices" }));
  return screen.findByRole("region", { name: "Devices with a copy" });
}
const device = async (name: string) => within(await devices()).findByRole("listitem", { name });

/** A device row's ⋯, opened. */
async function menuOf(name: string) {
  await userEvent.click(within(await device(name)).getByRole("button", { name: `Actions for ${name}` }));
  return screen.getByRole("menu");
}

/** Goes to one of the page's tabs, as a click on it does. */
const toTab = (name: string) => userEvent.click(screen.getByRole("tab", { name }));

describe("Settings › This device's tabs (fixes after 0.9.0-pre.1)", () => {
  it("are Overview, Offline, Attachments, Devices and Danger, each at its address, the bare one at Overview", async () => {
    api();
    const router = renderApp("/settings/this-device");
    await waitFor(() => expect(router.state.location.pathname).toBe("/settings/this-device/overview"));
    const tabs = await screen.findByRole("tablist", { name: "This device" });
    expect(within(tabs).getAllByRole("tab").map((t) => [t.textContent, t.getAttribute("href")])).toEqual([
      ["Overview", "/settings/this-device/overview"],
      ["Offline", "/settings/this-device/offline"],
      ["Attachments", "/settings/this-device/attachments"],
      ["Devices", "/settings/this-device/devices"],
      ["Danger", "/settings/this-device/danger"],
    ]);
    // Danger in the danger colour, as the vault page's.
    expect(within(tabs).getByRole("tab", { name: "Danger" })).toHaveClass("text-danger");
    expect(within(tabs).getByRole("tab", { name: "Devices" })).not.toHaveClass("text-danger");
  });

  it("Overview: the browser's storage as tiles, and a line per tab with its state", async () => {
    Object.defineProperty(navigator, "storage", {
      value: { estimate: async () => ({ usage: 3 * 1_048_576, quota: 2048 * 1_048_576 }), persisted: async () => true },
      configurable: true,
    });
    onTestFinished(() => void Reflect.deleteProperty(navigator, "storage"));
    api({ "GET /api/account/mirror-slots": () => json(200, [phone]) });
    renderApp("/settings/this-device/overview");
    const tiles = await screen.findByRole("list", { name: "This device at a glance" });
    await waitFor(() => expect(within(tiles).getAllByRole("listitem").map((t) => t.textContent)).toEqual(["Used3 MB", "Allowedabout 2 GB"]));
    const line = async (tab: string) => (await screen.findByRole("link", { name: tab })).closest("li")!;
    expect(await line("Offline")).toHaveTextContent("Offline · Off: your notes open only while you're online.");
    expect(await line("Offline")).toContainElement(screen.getByRole("link", { name: "Offline" }));
    expect(screen.getByRole("link", { name: "Offline" })).toHaveAttribute("href", "/settings/this-device/offline");
    expect(await line("Attachments")).toHaveTextContent("Attachments · Kept with the copy on this device, once it is on.");
    await waitFor(async () => expect(await line("Devices")).toHaveTextContent("Devices · 1 device keeps a copy of your notes."));
    expect(await line("Danger")).toHaveTextContent("Danger · Remove the copy from this device.");
  });

  it("Overview with a copy: whether the browser keeps it, the copy on, and the attachments' space", { timeout: 20_000 }, async () => {
    await turnedOn();
    await toTab("Overview");
    const tiles = await screen.findByRole("list", { name: "This device at a glance" });
    await waitFor(() => expect(within(tiles).getAllByRole("listitem").at(-1)).toHaveTextContent("When space runs shortMay be removed"));
    const line = (tab: string) => screen.getByRole("link", { name: tab }).closest("li")!;
    expect(line("Offline")).toHaveTextContent("Offline · On: your notes open here offline too.");
    expect(line("Attachments")).toHaveTextContent(/Attachments · 500 MB for opened ones; .* here\./);
  });
});

describe("Settings › This device (UX package spec §11.5)", () => {
  it("has a page of its own after Vaults, off by default, listing the devices with a copy as rows", async () => {
    api({ "GET /api/account/mirror-slots": () => json(200, [phone]) });
    renderApp("/settings/this-device/offline");
    expect(await screen.findByRole("switch", { name: "Keep my notes on this device" })).not.toBeChecked();
    expect(screen.queryByRole("switch", { name: "Keep new vaults on this device" })).not.toBeInTheDocument();
    expect(await device("Safari on iOS")).toHaveTextContent(/last online .* · had 2 changes waiting/);
  });

  it("turns on with the password checked first, and lists every vault but the discreet ones", { timeout: 20_000 }, async () => {
    const fake = await turnedOn();
    expect(calls(fake, "POST /api/session/confirm")).toHaveLength(1);
    expect(await calls(fake, "POST /api/account/mirror-slots")[0]!.json()).toEqual({ label: expect.any(String) });
    expect(screen.getByRole("switch", { name: "Keep my notes on this device" })).toBeChecked();
    expect(screen.getByRole("switch", { name: "Keep new vaults on this device" })).toBeChecked();
    // No list of vaults: each vault's page has its switch.
    expect(screen.queryByRole("checkbox", { name: "Keep Work on this device" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Vaults" })).toHaveAttribute("href", "/settings/vaults");
    await toTab("Attachments");
    expect(screen.getByRole("combobox", { name: "Space for opened attachments" })).toHaveDisplayValue("500 MB");
    expect(await device("Firefox on Linux")).toHaveTextContent("This device");
  });

  it("keeps nothing when the password is wrong", async () => {
    const fake = api({ "POST /api/session/confirm": () => json(400, { error: "The password is wrong." }) });
    renderApp("/settings/this-device/offline");
    await userEvent.click(await screen.findByRole("switch", { name: "Keep my notes on this device" }));
    const dialog = screen.getByRole("alertdialog");
    await userEvent.type(within(dialog).getByLabelText("Your password"), "wrong");
    await userEvent.click(within(dialog).getByRole("button", { name: "Keep them here" }));
    expect(await within(dialog).findByText("The password is wrong.")).toBeInTheDocument();
    expect(calls(fake, "POST /api/account/mirror-slots")).toHaveLength(0);
    expect(useOfflineCopy.getState().header).toBeNull();
  });

  it("Keep new vaults off keeps the vaults there are, by name; and keeps the budget", { timeout: 20_000 }, async () => {
    await turnedOn();
    await userEvent.click(screen.getByRole("switch", { name: "Keep new vaults on this device" }));
    await waitFor(() => expect(useOfflineCopy.getState().mirror!.choice).toMatchObject({ all: false, vaults: [work.id] }));
    expect(screen.getByRole("switch", { name: "Keep new vaults on this device" })).not.toBeChecked();
    await toTab("Attachments");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Space for opened attachments" }), "1 GB");
    await waitFor(() => expect(useOfflineCopy.getState().mirror!.choice.budget).toBe(1024 * 1_048_576));
  });

  it("lists under Kept offline only the vaults the session lists", { timeout: 20_000 }, async () => {
    await turnedOn();
    const mirror = useOfflineCopy.getState().mirror!;
    await act(() => mirror.choose((c) => ({ ...c, kept: { [work.id]: ["Projects"], "v-other": ["Plans"] } })));
    await toTab("Attachments");
    const kept = await screen.findByRole("list", { name: "Kept offline" });
    expect(kept).toHaveTextContent("Work / Projects");
    expect(kept).not.toHaveTextContent("Plans");
    expect(kept).not.toHaveTextContent("A vault");
    expect(within(kept).getAllByRole("listitem")).toHaveLength(1);
  });

  it("dims Keep new vaults and the budget offline, with Needs a connection", { timeout: 20_000 }, async () => {
    await turnedOn();
    const keepNew = () => screen.getByRole("switch", { name: "Keep new vaults on this device" });
    const budget = () => screen.getByRole("combobox", { name: "Space for opened attachments" });
    expect(keepNew()).toBeEnabled();
    expect(screen.queryByText("Needs a connection")).toBeNull();
    await toTab("Attachments");
    expect(budget()).toBeEnabled();
    act(() => useOfflineMode.setState({ offline: true }));
    expect(budget()).toBeDisabled();
    expect(budget()).toHaveAttribute("title", "Needs a connection");
    expect(within(screen.getByRole("region", { name: "Attachments" })).getByText("Needs a connection")).toBeInTheDocument();
    await toTab("Offline");
    expect(keepNew()).toBeDisabled();
    expect(keepNew()).toHaveAttribute("title", "Needs a connection");
    expect(within(screen.getByRole("region", { name: "Offline" })).getByText("Needs a connection")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("switch", { name: "Keep new vaults on this device" }));
    expect(useOfflineCopy.getState().mirror!.choice).toMatchObject({ all: true });
    expect(screen.queryByText(/can't be reached/)).toBeNull();
  });

  it("says nothing failed while the app is switching back online", { timeout: 20_000 }, async () => {
    let reachable = true;
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await turnedOn({ "GET /api/vaults": () => (reachable ? json(200, [work, diary]) : Promise.reject(new TypeError("Failed to fetch"))) }, queryClient);
    act(() => useOfflineMode.setState({ offline: true, phase: "uploading" }));
    reachable = false;
    await act(() => queryClient.invalidateQueries({ queryKey: ["vaults"] }));
    await waitFor(() => expect(queryClient.getQueryState(["vaults"])?.status).toBe("error"));
    expect(within(screen.getByRole("region", { name: "Offline" })).queryByText(/can't be reached/)).toBeNull();
    expect(screen.getByRole("switch", { name: "Keep new vaults on this device" })).toBeInTheDocument();
  });

  it("lists this device as This device once its copy is made", { timeout: 20_000 }, async () => {
    let made = false;
    await turnedOn({
      "GET /api/account/mirror-slots": () => json(200, made ? [thisDevice, phone] : [phone]),
      "POST /api/account/mirror-slots": () => {
        made = true;
        return json(201, { id: "s1", token: "tok", key, vaults: [{ id: work.id, tag: "t", canWrite: true, pending: false }] });
      },
    });
    expect(await device("Firefox on Linux")).toHaveTextContent("This device");
  });

  it("renames a device's copy, this one too, and lists it under the new name", async () => {
    let label = phone.label;
    const fake = api({
      "GET /api/account/mirror-slots": () => json(200, [thisDevice, { ...phone, label }]),
      "PUT /api/account/mirror-slots/*": async (r) => {
        label = ((await r.json()) as { label: string }).label;
        return noContent();
      },
    });
    renderApp("/settings/this-device/offline");
    // This device's own copy is renamed here too; it is removed under Remove the copy from this device.
    expect(within(await menuOf("Firefox on Linux")).getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["Rename…"]);
    await userEvent.keyboard("{Escape}");
    expect(within(await menuOf("Safari on iOS")).getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["Rename…", "Remove offline copy…"]);
    await userEvent.click(screen.getByRole("menuitem", { name: "Rename…" }));
    const dialog = screen.getByRole("dialog", { name: "Rename Safari on iOS" });
    const name = within(dialog).getByLabelText("New name");
    expect(within(dialog).getByRole("button", { name: "Rename" })).toBeDisabled();
    await userEvent.clear(name);
    await userEvent.type(name, "  My phone ");
    await userEvent.click(within(dialog).getByRole("button", { name: "Rename" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Rename Safari on iOS" })).not.toBeInTheDocument());
    const put = calls(fake, "PUT /api/account/mirror-slots/s2/label");
    expect(put).toHaveLength(1);
    expect(label).toBe("My phone");
    expect(await device("My phone")).toBeInTheDocument();
  });

  it("keeps the rename dialog open with the server's sentence when it refuses", async () => {
    api({ "PUT /api/account/mirror-slots/*": () => json(400, { error: "A label is one line of 1 to 64 characters." }) });
    renderApp("/settings/this-device/offline");
    await menuOf("Firefox on Linux");
    await userEvent.click(screen.getByRole("menuitem", { name: "Rename…" }));
    const dialog = screen.getByRole("dialog", { name: "Rename Firefox on Linux" });
    await userEvent.type(within(dialog).getByLabelText("New name"), " at work");
    await userEvent.click(within(dialog).getByRole("button", { name: "Rename" }));
    expect(await within(dialog).findByText("A label is one line of 1 to 64 characters.")).toBeInTheDocument();
  });

  it("removes another device's copy after naming what it hadn't uploaded", async () => {
    const fake = api();
    renderApp("/settings/this-device/offline");
    await menuOf("Safari on iOS");
    await userEvent.click(screen.getByRole("menuitem", { name: "Remove offline copy…" }));
    const dialog = screen.getByRole("alertdialog", { name: "Remove the copy on Safari on iOS?" });
    expect(dialog).toHaveTextContent("2 changes on that device haven't uploaded and will be lost.");
    // Changes waiting there: the password, as for a vault's deletion.
    expect(within(dialog).getByRole("button", { name: "Remove" })).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText("Your password"), "correct horse battery");
    await userEvent.click(within(dialog).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(calls(fake, "POST /api/account/mirror-slots/s2/remove")).toHaveLength(1));
    expect(await calls(fake, "POST /api/account/mirror-slots/s2/remove")[0]!.json()).toEqual({ password: "correct horse battery" });
  });

  it("the remove dialog always says changes not uploaded are lost", async () => {
    const fake = api({ "GET /api/account/mirror-slots": () => json(200, [thisDevice, { ...phone, waiting: 0 }]) });
    renderApp("/settings/this-device/offline");
    await menuOf("Safari on iOS");
    await userEvent.click(screen.getByRole("menuitem", { name: "Remove offline copy…" }));
    const dialog = screen.getByRole("alertdialog", { name: "Remove the copy on Safari on iOS?" });
    expect(dialog).toHaveTextContent("Nothing was waiting at its last contact; any changes it has made since will be lost.");
    expect(dialog).toHaveTextContent("Enter your password to remove it.");
    expect(within(dialog).getByRole("button", { name: "Remove" })).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText("Your password"), "correct horse battery");
    await userEvent.click(within(dialog).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(calls(fake, "POST /api/account/mirror-slots/s2/remove")).toHaveLength(1));
    expect(calls(fake, "DELETE /api/account/mirror-slots/s2")).toHaveLength(0);
  });

  it("asks for the password when the device's count isn't known yet, and says so", async () => {
    const fake = api({ "GET /api/account/mirror-slots": () => json(200, [thisDevice, { ...phone, waiting: null }]) });
    renderApp("/settings/this-device/offline");
    expect(await device("Safari on iOS")).not.toHaveTextContent("waiting");
    await menuOf("Safari on iOS");
    await userEvent.click(screen.getByRole("menuitem", { name: "Remove offline copy…" }));
    const dialog = screen.getByRole("alertdialog");
    expect(dialog).toHaveTextContent("That device hasn't said yet whether it has changes waiting; any it has will be lost.");
    await userEvent.type(within(dialog).getByLabelText("Your password"), "correct horse battery");
    await userEvent.click(within(dialog).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(calls(fake, "POST /api/account/mirror-slots/s2/remove")).toHaveLength(1));
  });

  it("shows the server's sentence when a removal is refused", async () => {
    api({
      "GET /api/account/mirror-slots": () => json(200, [thisDevice, { ...phone, waiting: 0 }]),
      "POST /api/account/mirror-slots/s2/remove": () => json(403, { error: "Only sessions remove offline copies." }),
    });
    renderApp("/settings/this-device/offline");
    await menuOf("Safari on iOS");
    await userEvent.click(screen.getByRole("menuitem", { name: "Remove offline copy…" }));
    const dialog = screen.getByRole("alertdialog");
    await userEvent.type(within(dialog).getByLabelText("Your password"), "correct horse battery");
    await userEvent.click(within(dialog).getByRole("button", { name: "Remove" }));
    expect(await within(dialog).findByText("Only sessions remove offline copies.")).toBeInTheDocument();
  });

  it("removes the copy from this device, and its place in the list", { timeout: 20_000 }, async () => {
    const fake = await turnedOn();
    await toTab("Danger");
    await userEvent.click(screen.getByRole("button", { name: "Remove the copy" }));
    await userEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(useOfflineCopy.getState().header).toBeNull());
    expect(calls(fake, "DELETE /api/account/mirror-slots/s1")).toHaveLength(1);
    expect(screen.getByRole("tabpanel")).toHaveTextContent("This device keeps no copy of your notes.");
    await toTab("Offline");
    expect(screen.getByRole("switch", { name: "Keep my notes on this device" })).not.toBeChecked();
  });
  it("with the copy locked the section says Changes that haven't uploaded go with the copy, and the dialog that they will be lost", { timeout: 20_000 }, async () => {
    await turnedOn();
    await act(() => lockCopy());
    await toTab("Danger");
    const section = await screen.findByRole("region", { name: "Remove the copy from this device" });
    expect(section).toHaveTextContent("Changes that haven't uploaded go with the copy.");
    expect(section).not.toHaveTextContent("Everything on this device is uploaded.");
    await userEvent.click(within(section).getByRole("button", { name: "Remove the copy" }));
    expect(screen.getByRole("alertdialog")).toHaveTextContent(
      "The locked copy's changes can't be counted; any that haven't uploaded will be lost. Your notes stay in Kumbu²; this device no longer has them offline.",
    );
  });

  describe("a switch cut off by a reload either finishes at the next start or says it didn't", () => {
    async function keepThemHere() {
      renderApp("/settings/this-device/offline");
      await userEvent.click(await screen.findByRole("switch", { name: "Keep my notes on this device" }));
      const dialog = screen.getByRole("alertdialog", { name: "Keep your notes on this device" });
      await userEvent.type(within(dialog).getByLabelText("Your password"), "correct horse");
      await userEvent.click(within(dialog).getByRole("button", { name: "Keep them here" }));
    }

    /** A reload: the tab's memory goes, what the browser stored stays. */
    function reload() {
      useOfflineCopy.getState().mirror?.lock();
      useOfflineCopy.getState().clear();
      cleanup();
      useSession.getState().reset();
    }

    it("says it didn't when the copy wasn't made", async () => {
      const fake = api({ "POST /api/account/mirror-slots": () => new Promise<Response>(() => {}) });
      await keepThemHere();
      await waitFor(() => expect(calls(fake, "POST /api/account/mirror-slots")).toHaveLength(1));
      reload();
      api();
      renderApp("/settings/this-device/offline");
      expect(await screen.findByText("Keeping your notes on this device didn't finish. Turn it on again.")).toBeInTheDocument();
      expect(screen.getByRole("switch", { name: "Keep my notes on this device" })).not.toBeChecked();
    });

    it("finishes when the copy was made", { timeout: 20_000 }, async () => {
      const persist = vi.fn(() => new Promise<boolean>(() => {}));
      Object.defineProperty(navigator, "storage", { value: { persist }, configurable: true });
      api();
      await keepThemHere();
      await waitFor(() => expect(persist).toHaveBeenCalledTimes(1));
      reload();
      persist.mockImplementation(() => Promise.resolve(true));
      let answer!: () => void;
      const answered = new Promise<void>((r) => (answer = r));
      const fake = api({
        "POST /api/account/mirror-slots/contact": async () => (
          await answered, json(200, { id: "s1", key, vaults: [{ id: work.id, tag: "t", canWrite: true, pending: false }] })
        ),
      });
      renderApp("/settings/this-device/offline");
      // While the copy opens, nothing says the switch didn't finish.
      await waitFor(() => expect(calls(fake, "POST /api/account/mirror-slots/contact")).toHaveLength(1));
      await new Promise((r) => setTimeout(r, 100));
      expect(screen.queryByText(/didn't finish/)).toBeNull();
      answer();
      await screen.findByRole("switch", { name: "Keep new vaults on this device" }, { timeout: 10_000 });
      expect(screen.getByRole("switch", { name: "Keep my notes on this device" })).toBeChecked();
      await waitFor(() => expect(persist).toHaveBeenCalledTimes(2));
      expect(screen.queryByText(/didn't finish/)).toBeNull();
      Reflect.deleteProperty(navigator, "storage");
    });
  });

  it("removes its place in the list when this session hasn't made contact with it yet", { timeout: 20_000 }, async () => {
    // As after a new sign-in on this device: the slot is this browser's only once this session hands in its token.
    let contacted = false;
    const fake = await turnedOn({
      "POST /api/account/mirror-slots/contact": () => ((contacted = true), json(200, { id: "s1", key, vaults: [{ id: work.id, tag: "t", canWrite: true, pending: false }] })),
      "DELETE /api/account/mirror-slots/s1": () => (contacted ? noContent() : json(400, { error: "Needs your password.", code: "changes-waiting" })),
    });
    contacted = false;
    await toTab("Danger");
    await userEvent.click(await screen.findByRole("button", { name: "Remove the copy" }));
    await userEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(useOfflineCopy.getState().header).toBeNull());
    expect(contacted).toBe(true);
    expect(calls(fake, "DELETE /api/account/mirror-slots/s1")).toHaveLength(1);
  });
  it("re-encrypting with a copy here keeps the session and the new recovery key on screen, and removes the copy", { timeout: 20_000 }, async () => {
    // Re-encrypting removes every slot, this one too: its next contact answers that it is gone.
    let reencrypted = false;
    let router!: ReturnType<typeof renderApp>;
    await turnedOn({
      "POST /api/account/reencrypt": () => ((reencrypted = true), json(200, { recoveryKey: "WXYZ-2345-6789-ABCD" })),
      "POST /api/account/mirror-slots/contact": () => (reencrypted
        ? json(404, { error: "This offline copy was removed.", code: "mirror-wipe" })
        : json(200, { id: "s1", key, vaults: [{ id: work.id, tag: "t", canWrite: true, pending: false }] })),
    }, undefined, (r) => (router = r));
    await router.navigate("/settings/account/keys");
    await userEvent.click(within(await screen.findByRole("group", { name: "Re-encrypt all my vaults" })).getByRole("button", { name: "Re-encrypt…" }));
    const asking = screen.getByRole("alertdialog", { name: "Re-encrypt all my vaults?" });
    await userEvent.type(within(asking).getByLabelText("Current password"), "my password");
    await userEvent.click(within(asking).getByRole("button", { name: "Re-encrypt all my vaults" }));
    const part = await screen.findByRole("dialog", { name: "Your vaults have new keys" });
    expect(within(part).getByText("WXYZ-2345-6789-ABCD")).toBeInTheDocument();
    await waitFor(() => expect(useOfflineCopy.getState().header).toBeNull());
    expect(useSession.getState().user).not.toBeNull();
    expect(router.state.location.pathname).toBe("/settings/account/keys");
    expect(within(part).getByText("WXYZ-2345-6789-ABCD")).toBeInTheDocument();
    // Once the key was seen, a copy found gone ends the session in the tab again.
    Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn().mockResolvedValue(undefined) }, configurable: true });
    await userEvent.click(within(part).getByRole("button", { name: "Copy" }));
    await userEvent.click(within(part).getByLabelText(/I have stored my recovery key/));
    await userEvent.click(within(part).getByRole("button", { name: "Continue" }));
    await wipeCopy(null);
    expect(useSession.getState().user).toBeNull();
  });
});
