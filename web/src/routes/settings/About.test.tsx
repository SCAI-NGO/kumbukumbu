// SPDX-License-Identifier: AGPL-3.0-or-later
import { act, cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../../state/editor";
import { useSession } from "../../state/session";
import { fakeApi, json, renderApp, user } from "../../test/app";
import { listenForInstall } from "../../update/install";
import { useUpdate } from "../../update/store";

const version = vi.hoisted(() => ({ app: "0.2.0+a6362ec" }));
vi.mock("../../update/version", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../update/version")>();
  return {
    ...actual,
    get appVersion() {
      return version.app;
    },
  };
});

function api(overrides: Record<string, (r: Request) => Response | Promise<Response>> = {}) {
  return fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [{ name: "Work", notes: 3 }, { name: "Diary", notes: 1 }]),
    "GET /api/account/preferences": () => json(200, { askPasswordForDownloads: true }),
    "GET /api/vault-events": () => json(200, []),
    "GET /api/account/storage": () => json(200, { used: 4096, limit: null }),
    "GET /api/account/calendar": () => json(200, { zone: "Europe/Vienna", serverZone: "Europe/Vienna" }),
    ...overrides,
  });
}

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

describe("Settings: About", () => {
  it("shows the app's version, and the server's when it differs", async () => {
    api();
    renderApp("/settings/about/kumbu");
    const about = await screen.findByRole("region", { name: "About" });
    expect(about).toHaveTextContent("Kumbu² 0.2.0 (a6362ec)");
    expect(about).not.toHaveTextContent("Server:");

    act(() => useUpdate.getState().report("0.2.1+b0b0b0b"));
    expect(about).toHaveTextContent("Server: 0.2.1 (b0b0b0b)");
    act(() => useUpdate.setState({ server: null, available: null }));
  });

  it("calls a local build a development build", async () => {
    version.app = "0.0.0-dev";
    try {
      api();
      renderApp("/settings/about/kumbu");
      const about = await screen.findByRole("region", { name: "About" });
      expect(about).toHaveTextContent("Kumbu² development build");
      expect(about).not.toHaveTextContent("0.0.0");
    } finally {
      version.app = "0.2.0+a6362ec";
    }
  });
});

const chrome = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const android = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
// iPadOS's Safari calls itself a Mac; only its touch screen tells them apart.
const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15";
const firefox = "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0";

function browser(userAgent: string, { touch = 0, standalone = false } = {}) {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
  // jsdom has no touch screen to spy on.
  Object.defineProperty(navigator, "maxTouchPoints", { value: touch, configurable: true });
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: standalone && q === "(display-mode: standalone)", addEventListener() {}, removeEventListener() {} }));
}

/** Chrome's event, as it comes on load: `prompt` shows the browser's own question. */
function offerInstall() {
  const event = Object.assign(new Event("beforeinstallprompt", { cancelable: true }), { prompt: vi.fn(() => Promise.resolve()) });
  act(() => void window.dispatchEvent(event));
  return event;
}

async function installSection() {
  api();
  renderApp("/settings/about/kumbu");
  return screen.findByRole("region", { name: "Install as an app" });
}

describe("Settings: About, Install as an app", () => {
  beforeAll(() => listenForInstall());
  // Whatever a test offered is gone before the next.
  afterEach(() => void window.dispatchEvent(new Event("appinstalled")));

  it("installs through Chrome's and Edge's own prompt", async () => {
    browser(chrome);
    const event = offerInstall();
    expect(event.defaultPrevented).toBe(true);
    const install = await installSection();
    expect(install).toHaveAttribute("id", "install");
    expect(within(install).queryAllByRole("list")).toHaveLength(0);

    await userEvent.click(within(install).getByRole("button", { name: "Install Kumbu²" }));
    expect(event.prompt).toHaveBeenCalledOnce();
    // A prompt is good for one question: the browser offers a new one if it may.
    expect(within(install).queryByRole("button", { name: "Install Kumbu²" })).not.toBeInTheDocument();
  });

  it("shows the button once the browser offers it, and hides it once installed", async () => {
    browser(android, { touch: 5 });
    const install = await installSection();
    expect(within(install).queryByRole("button")).not.toBeInTheDocument();
    offerInstall();
    expect(within(install).getByRole("button", { name: "Install Kumbu²" })).toBeInTheDocument();
    act(() => void window.dispatchEvent(new Event("appinstalled")));
    expect(within(install).queryByRole("button")).not.toBeInTheDocument();
  });

  it("says so when it already runs as an installed app", async () => {
    browser(chrome, { standalone: true });
    offerInstall();
    const install = await installSection();
    expect(install).toHaveTextContent("Kumbu² is installed as an app on this device.");
    expect(within(install).queryByRole("button")).not.toBeInTheDocument();
    expect(within(install).queryAllByRole("list")).toHaveLength(0);
  });

  it.each([
    ["an iPhone", iphone, 5],
    ["an iPad", mac, 5],
  ])("shows only the iOS steps on %s", async (_, userAgent, touch) => {
    browser(userAgent, { touch });
    const install = await installSection();
    const lists = within(install).getAllByRole("list");
    expect(lists).toHaveLength(1);
    expect(lists[0]).toHaveTextContent("Share");
    expect(lists[0]).toHaveTextContent("Add to Home Screen");
    expect(install).not.toHaveTextContent("⋮");
    expect(install).not.toHaveTextContent("address bar");
  });

  it("shows only Android's steps there until Chrome offers its prompt", async () => {
    browser(android, { touch: 5 });
    const install = await installSection();
    const lists = within(install).getAllByRole("list");
    expect(lists).toHaveLength(1);
    expect(lists[0]).toHaveTextContent("⋮");
    expect(lists[0]).toHaveTextContent("Install app");
    expect(install).not.toHaveTextContent("Add to Home Screen");
  });

  it("shows only the desktop's steps in Chrome until it offers its prompt", async () => {
    browser(chrome);
    const install = await installSection();
    const lists = within(install).getAllByRole("list");
    expect(lists).toHaveLength(1);
    expect(lists[0]).toHaveTextContent("address bar");
  });

  it("shows Add to Dock in Safari on the Mac", async () => {
    browser(mac);
    const install = await installSection();
    expect(within(install).getAllByRole("list")).toHaveLength(1);
    expect(install).toHaveTextContent("Add to Dock");
    expect(install).not.toHaveTextContent("Add to Home Screen");
  });

  it("says which browsers can where this one can't", async () => {
    browser(firefox);
    const install = await installSection();
    expect(within(install).queryAllByRole("list")).toHaveLength(0);
    expect(install).toHaveTextContent("This browser can't install Kumbu² as an app. Chrome and Edge can, and Safari on iPhone, iPad and the Mac.");
  });
});
