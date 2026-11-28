// SPDX-License-Identifier: AGPL-3.0-or-later
import { focusManager, onlineManager, QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { followSession } from "../discreet/hideAgain";
import { useDiscreet } from "../discreet/state";
import { mirrorHttp } from "../offline/engines";
import { fakeApi, json, noContent } from "../test/app";
import { api, call } from "./client";
import { BACKGROUND_HEADER, noteInput, USE_HEADER, USE_MS } from "./use";

const vaults = [{ id: "v1", name: "Work", canWrite: true, shared: false, level: "owner", discreet: false, pending: false }];

const sent = (fetch: ReturnType<typeof fakeApi>) => fetch.mock.calls.map(([r]) => r as Request);
const marked = (r: Request) => r.headers.get(USE_HEADER);
const background = (r: Request) => r.headers.get(BACKGROUND_HEADER);

/** Long past the page's load and any input before. */
const later = () => vi.setSystemTime(Date.now() + USE_MS + 1_000);

// The clock only moves on: an input of one test is long past in the next.
beforeAll(() => vi.useFakeTimers({ toFake: ["Date"] }));
afterAll(() => vi.useRealTimers());
beforeEach(later);

afterEach(() => {
  vi.unstubAllGlobals();
  onlineManager.setOnline(true);
  focusManager.setFocused(undefined);
  useDiscreet.setState({ unsent: false, hiding: false });
});

describe("which requests are a person's", () => {
  it("a read the app makes by itself carries no use mark", async () => {
    const fetch = fakeApi({ "GET /api/vaults": () => json(200, vaults) });
    await api.GET("/api/vaults");
    expect(sent(fetch).map(marked)).toEqual([null]);
  });

  it("the refetches after a reconnect and on focus carry no use mark", async () => {
    const fetch = fakeApi({ "GET /api/vaults": () => json(200, vaults) });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    // As QueryClientProvider does: the client follows the browser's focus and connection.
    queryClient.mount();
    const observer = new QueryObserver(queryClient, { queryKey: ["vaults"], queryFn: () => call(api.GET("/api/vaults")) });
    const stop = observer.subscribe(() => {});
    await vi.waitFor(() => expect(sent(fetch)).toHaveLength(1));
    later();
    onlineManager.setOnline(false);
    onlineManager.setOnline(true);
    await vi.waitFor(() => expect(sent(fetch)).toHaveLength(2));
    await vi.waitFor(() => expect(observer.getCurrentResult().isFetching).toBe(false));
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await vi.waitFor(() => expect(sent(fetch)).toHaveLength(3));
    stop();
    queryClient.unmount();
    expect(sent(fetch).slice(1).map(marked)).toEqual([null, null]);
  });

  it("opening a note, a search and a console command carry the use mark", async () => {
    const fetch = fakeApi({
      "GET /api/notes/Work/a.md": () => json(200, { path: "/Work/a.md", content: "a", version: "v1" }),
      "GET /api/search": () => json(200, { results: [] }),
      "POST /api/console": () => json(200, { cwd: "/Work", output: [] }),
    });
    noteInput({ isTrusted: true } as Event);
    await api.GET("/api/notes/{vault}/{path}", { params: { path: { vault: "Work", path: "a.md" } } });
    await api.GET("/api/search", { params: { query: { q: "a" } } });
    await api.POST("/api/console", { body: { line: "ls", cwd: "/Work" } as never });
    expect(sent(fetch).map(marked)).toEqual(["1", "1", "1"]);
  });

  it("a request carries the use mark only within its time after the person's last input", async () => {
    const fetch = fakeApi({ "GET /api/vaults": () => json(200, vaults) });
    noteInput({ isTrusted: true } as Event);
    vi.setSystemTime(Date.now() + USE_MS);
    await api.GET("/api/vaults");
    vi.setSystemTime(Date.now() + 1);
    await api.GET("/api/vaults");
    expect(sent(fetch).map(marked)).toEqual(["1", null]);
  });

  it("a request half a minute after the person's last input is no longer theirs", async () => {
    const fetch = fakeApi({ "GET /api/vaults": () => json(200, vaults) });
    noteInput({ isTrusted: true } as Event);
    vi.setSystemTime(Date.now() + 30_001);
    await api.GET("/api/vaults");
    expect(sent(fetch).map(marked)).toEqual([null]);
  });

  it("with the clock set back past the person's last input, a request isn't theirs", async () => {
    const fetch = fakeApi({ "GET /api/vaults": () => json(200, vaults) });
    noteInput({ isTrusted: true } as Event);
    const at = Date.now();
    vi.setSystemTime(at - 60_000);
    await api.GET("/api/vaults");
    vi.setSystemTime(at + 1_000);
    expect(sent(fetch).map(marked)).toEqual([null]);
  });

  it("an event a script dispatched is not a person's input", async () => {
    const fetch = fakeApi({ "GET /api/vaults": () => json(200, vaults) });
    window.dispatchEvent(new Event("pointerdown"));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
    noteInput({ isTrusted: false } as Event);
    await api.GET("/api/vaults");
    expect(sent(fetch).map(marked)).toEqual([null]);
  });

  it("the offline engines' requests go as background, never with the use mark", async () => {
    noteInput({ isTrusted: true } as Event);
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => json(200, []));
    vi.stubGlobal("fetch", fetch);
    await mirrorHttp({ method: "PUT", url: `${window.location.origin}/api/notes/Work/a.md`, headers: { "Content-Type": "application/json" }, body: "{}" });
    const headers = new Headers(fetch.mock.calls[0][1]?.headers);
    expect(headers.get(BACKGROUND_HEADER)).toBe("1");
    expect(headers.get(USE_HEADER)).toBeNull();
  });

  it("the hide sent again after a session read goes as background, never with the use mark", async () => {
    noteInput({ isTrusted: true } as Event);
    const fetch = fakeApi({ "POST /api/account/discreet/hide": () => noContent() });
    useDiscreet.setState({ unsent: true, hiding: false });
    followSession(new QueryClient(), () => {}, "/", { revealed: true, until: null });
    await vi.waitFor(() => expect(sent(fetch)).toHaveLength(1));
    expect(sent(fetch).map(background)).toEqual(["1"]);
    expect(sent(fetch).map(marked)).toEqual([null]);
  });
});

describe("the page's load", () => {
  afterEach(() => sessionStorage.clear());

  it("a load is the person's: its first requests carry the use mark", async () => {
    vi.resetModules();
    const { api: fresh } = await import("./client");
    const fetch = fakeApi({ "GET /api/vaults": () => json(200, vaults) });
    await fresh.GET("/api/vaults");
    expect(sent(fetch).map(marked)).toEqual(["1"]);
  });

  it("listens for the person's pointer, keys, touch, wheel and back and forward", async () => {
    const listened = vi.spyOn(window, "addEventListener");
    vi.resetModules();
    const { noteInput: fresh } = await import("./use");
    const types = listened.mock.calls.filter(([, listener, options]) => listener === fresh && (options as AddEventListenerOptions)?.capture).map(([type]) => type);
    listened.mockRestore();
    expect(types.sort()).toEqual(["keydown", "pointerdown", "popstate", "touchstart", "wheel"]);
  });

  it("the time carried over a reload is never later than the load", async () => {
    const { keepUseAcrossReload, noteInput: input } = await import("./use");
    input({ isTrusted: true } as Event);
    const at = Date.now();
    vi.setSystemTime(at - 60 * 60_000);
    keepUseAcrossReload();
    vi.resetModules();
    const { api: fresh } = await import("./client");
    const fetch = fakeApi({ "GET /api/vaults": () => json(200, vaults) });
    await fresh.GET("/api/vaults");
    vi.setSystemTime(Date.now() + 30_001);
    await fresh.GET("/api/vaults");
    vi.setSystemTime(at + 1_000);
    expect(sent(fetch).map(marked)).toEqual(["1", null]);
  });

  it("a time carried for a reload that didn't happen soon after is forgotten: the load is the person's", async () => {
    const { keepUseAcrossReload } = await import("./use");
    keepUseAcrossReload();
    vi.setSystemTime(Date.now() + 11_000);
    vi.resetModules();
    const { api: fresh } = await import("./client");
    const fetch = fakeApi({ "GET /api/vaults": () => json(200, vaults) });
    await fresh.GET("/api/vaults");
    expect(sent(fetch).map(marked)).toEqual(["1"]);
  });

  it("a reload the app makes by itself keeps the time of the person's last input, not the load's", async () => {
    const { keepUseAcrossReload } = await import("./use");
    keepUseAcrossReload();
    vi.resetModules();
    const { api: fresh } = await import("./client");
    const fetch = fakeApi({ "GET /api/vaults": () => json(200, vaults) });
    await fresh.GET("/api/vaults");
    // Read once: the next load, by the person, is theirs again.
    vi.resetModules();
    const { api: next } = await import("./client");
    await next.GET("/api/vaults");
    expect(sent(fetch).map(marked)).toEqual([null, "1"]);
  });
});
