// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient } from "@tanstack/react-query";
import { userKey } from "eidolon-core/store/mirror";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSeen } from "../callouts/choice";
import { forgetEmojiState, keepSkinTone, skinTone } from "../emoji/recent";
import { followVaults, useDiscreet } from "../discreet/state";
import { i18n, storedLanguage } from "../i18n/i18n";
import { setAutoRefresh, storedAutoRefresh } from "../note/autoRefresh";
import { readCsvDelimiter, writeCsvDelimiter } from "../note/blocks/csv";
import { useTreeOrder } from "../shell/treeOrder";
import { useSession } from "../state/session";
import { bodiesOf } from "../test/calendar";
import { fakeApi, json, user } from "../test/app";
import { useChosenVoice } from "../voice/api";
import { forgetAccountSync, pendingKeyOf, type AccountSettings } from "./account";
import { syncAccount } from "./sync";

/** Where Ada's pending changes are kept. */
let PENDING: string;

const none: AccountSettings = { language: null, voice: null, skinTone: null, csvDelimiter: null, autoRefresh: null, treeOrders: {}, discoveriesSeen: [], providersTold: [] };

/** The account holding `held`, every write answered (or refused with `status`); Work and the discreet Diary listed. */
function account(held: Partial<AccountSettings> = {}, status = 200) {
  return fakeApi({
    "GET /api/account/settings": () => json(200, { ...none, ...held }),
    "PATCH /api/account/settings": () => (status === 200 ? json(200, { ...none, ...held }) : json(status, { error: "No." })),
    "GET /api/vaults": () =>
      json(200, [
        { name: "Work", notes: 1, embeddings: "internal", canWrite: true, level: "owner" },
        { name: "Diary", notes: 1, embeddings: "internal", canWrite: true, level: "owner", discreet: true },
      ]),
  });
}

const patches = (fetch: ReturnType<typeof fakeApi>) => bodiesOf(fetch, "PATCH", "/api/account/settings");
const pending = () => JSON.parse(localStorage.getItem(PENDING) ?? "[]") as string[];

/** As the app does: the discreet vaults known from the vault list, once it is read. */
function sync() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  followVaults(queryClient);
  return syncAccount(queryClient, useSession.getState().user!.id);
}

beforeEach(async () => {
  PENDING = pendingKeyOf(await userKey(user.id));
  localStorage.clear();
  forgetEmojiState();
  forgetAccountSync();
  useSeen.setState({ seen: new Set() });
  useSession.getState().signedIn({ user, previousSignInAt: null });
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await i18n.changeLanguage("en");
  useSession.getState().reset();
  useDiscreet.getState().reset();
});

describe("settings on the account", () => {
  it("a setting the account holds wins, and becomes the device's copy without being sent back", async () => {
    localStorage.setItem("kumbu.emoji.skinTone", "dark");
    localStorage.setItem("kumbu.csvDelimiter", ",");
    const fetch = account({ skinTone: "light", csvDelimiter: "\t", autoRefresh: true, language: "de" });
    await sync();
    expect(skinTone()).toBe("light");
    expect(localStorage.getItem("kumbu.emoji.skinTone")).toBe("light");
    expect(readCsvDelimiter()).toBe("\t");
    expect(storedAutoRefresh()).toBe(true);
    expect(storedLanguage()).toBe("de");
    expect(await patches(fetch)).toEqual([]);
  });

  it("a setting the account never had is sent from the device that has one: the first device wins", async () => {
    localStorage.setItem("kumbu.emoji.skinTone", "dark");
    localStorage.setItem("kumbu.query.voice:voice", JSON.stringify("adam"));
    localStorage.setItem("kumbu.treeOrder.Work", "changed");
    const fetch = account({ csvDelimiter: "," });
    await sync();
    await waitFor(async () => expect(await patches(fetch)).toEqual([{ skinTone: "dark", voice: "adam" }, { treeOrders: { Work: "changed" } }]));
  });

  it("a change still pending on this device wins over the account's, is sent and no longer pending", async () => {
    localStorage.setItem("kumbu.csvDelimiter", ",");
    localStorage.setItem(PENDING, JSON.stringify(["csvDelimiter"]));
    const fetch = account({ csvDelimiter: ";" });
    await sync();
    expect(readCsvDelimiter()).toBe(",");
    await waitFor(async () => expect(await patches(fetch)).toEqual([{ csvDelimiter: "," }]));
    await waitFor(() => expect(pending()).toEqual([]));
  });

  it("a change made before sign-in is the device's copy only, sent as the first device's; one that can't be sent once signed in is pending", async () => {
    forgetAccountSync();
    keepSkinTone("light");
    expect(Object.keys(localStorage).filter((k) => k.startsWith("kumbu.settings.pending"))).toEqual([]);
    const fetch = account({}, 500);
    await sync();
    // The first device's rule sent it, and it failed: tried again by the same rule at the next start.
    await waitFor(async () => expect(await patches(fetch)).toEqual([{ skinTone: "light" }]));
    setAutoRefresh(true);
    await waitFor(async () => expect(await patches(fetch)).toHaveLength(2));
    await waitFor(() => expect(pending()).toEqual(["autoRefresh"]));
  });

  it("one person's pending change is never sent to another's account", async () => {
    localStorage.setItem("kumbu.csvDelimiter", ",");
    localStorage.setItem(PENDING, JSON.stringify(["csvDelimiter"]));
    useSession.getState().signedIn({ user: { ...user, id: "u2", username: "bea", display: "Bea" }, previousSignInAt: null });
    const fetch = account({ csvDelimiter: "\t" });
    await sync();
    expect(readCsvDelimiter()).toBe("\t");
    expect(await patches(fetch)).toEqual([]);
    // Still Ada's, for her next start.
    expect(pending()).toEqual(["csvDelimiter"]);
  });

  it("a change the server refuses is dropped, and a refused tree order holds back nothing else", async () => {
    localStorage.setItem("kumbu.csvDelimiter", ",");
    localStorage.setItem("kumbu.treeOrder.Gone", "created");
    localStorage.setItem(PENDING, JSON.stringify(["csvDelimiter", "treeOrders.Gone"]));
    const fetch = fakeApi({
      "GET /api/account/settings": () => json(200, { ...none, treeOrders: { Gone: "name" } }),
      "PATCH /api/account/settings": async (r) =>
        "treeOrders" in ((await r.clone().json()) as object) ? json(400, { error: "There is no vault 'Gone'." }) : json(200, none),
      "GET /api/vaults": () => json(200, []),
    });
    await sync();
    await waitFor(async () => expect(await patches(fetch)).toEqual([{ csvDelimiter: "," }, { treeOrders: { Gone: "created" } }]));
    await waitFor(() => expect(pending()).toEqual([]));
  });

  it("a change sent once signed in is not pending", async () => {
    const fetch = account();
    await sync();
    writeCsvDelimiter("\t");
    const { result } = renderHook(() => useChosenVoice());
    act(() => result.current[1]("rachel"));
    expect(result.current[0]).toBe("rachel");
    await waitFor(async () => expect(await patches(fetch)).toEqual([{ csvDelimiter: "\t" }, { voice: "rachel" }]));
    expect(pending()).toEqual([]);
  });

  it("discoveries seen are merged both ways", async () => {
    localStorage.setItem("kumbu.discoveries.seen", JSON.stringify(["a1", "b2"]));
    useSeen.setState({ seen: new Set(["a1", "b2"]) });
    const fetch = account({ discoveriesSeen: ["b2", "c3"] });
    await sync();
    expect([...useSeen.getState().seen]).toEqual(["a1", "b2", "c3"]);
    expect(JSON.parse(localStorage.getItem("kumbu.discoveries.seen")!)).toEqual(["a1", "b2", "c3"]);
    await waitFor(async () => expect(await patches(fetch)).toEqual([{ discoveriesSeen: ["a1"] }]));
    act(() => useSeen.getState().see("d4"));
    await waitFor(async () => expect((await patches(fetch)).at(-1)).toEqual({ discoveriesSeen: ["d4"] }));
  });

  it("a discreet vault's order comes from the account and goes to it, and is kept for the page only", async () => {
    const fetch = account({ treeOrders: { Work: "created", Diary: "changed" } });
    await sync();
    expect(localStorage.getItem("kumbu.treeOrder.Work")).toBe("created");
    expect(localStorage.getItem("kumbu.treeOrder.Diary")).toBeNull();
    const { result } = renderHook(() => useTreeOrder("Diary"));
    expect(result.current[0]).toBe("changed");
    act(() => result.current[1]("name-desc"));
    expect(result.current[0]).toBe("name-desc");
    expect(localStorage.getItem("kumbu.treeOrder.Diary")).toBeNull();
    await waitFor(async () => expect(await patches(fetch)).toEqual([{ treeOrders: { Diary: "name-desc" } }]));
  });

  it("a discreet vault's order that can't be sent is never kept as pending", async () => {
    const { result } = renderHook(() => useTreeOrder("Diary"));
    act(() => useDiscreet.getState().setFromVaults([{ name: "Diary", discreet: true }]));
    act(() => result.current[1]("name-desc"));
    const fetch = account({}, 500);
    await sync();
    act(() => result.current[1]("changed"));
    await waitFor(async () => expect(await patches(fetch)).toEqual([{ treeOrders: { Diary: "name-desc" } }, { treeOrders: { Diary: "changed" } }]));
    expect(localStorage.getItem(PENDING)).toBeNull();
  });
});
