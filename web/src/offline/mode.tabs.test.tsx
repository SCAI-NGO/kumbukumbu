// SPDX-License-Identifier: AGPL-3.0-or-later
// The offline mode across real tabs of the app (offline mode design §3a): each tab a fresh copy of the module, on the
// browser's BroadcastChannel and one set of Web Locks, as two tabs of one browser.
import { HOLD_MS } from "eidolon-core/mode/mode";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

/** Web Locks as one browser has them: a lock is held by one tab at a time, the others queue for it. */
function browserLocks() {
  const tails = new Map<string, Promise<void>>();
  return {
    request(name: string, options: unknown, grant?: unknown) {
      const fn = (grant ?? options) as () => Promise<unknown>;
      const signal = grant === undefined ? undefined : (options as { signal?: AbortSignal }).signal;
      const result = (tails.get(name) ?? Promise.resolve()).then(() => {
        if (signal?.aborted) throw new DOMException("Given up", "AbortError");
        return fn();
      });
      tails.set(name, result.then(() => undefined, () => undefined));
      return result;
    },
  };
}

type Mode = typeof import("./mode");
type Session = typeof import("../state/session");

/** A new tab: its own copy of the app's modules. */
async function openTab(): Promise<{ mode: Mode; session: Session }> {
  vi.resetModules();
  const [mode, session] = await Promise.all([import("./mode"), import("../state/session")]);
  return { mode, session };
}

const tabs: Mode[] = [];

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  Object.defineProperty(navigator, "locks", { value: browserLocks(), configurable: true });
});

afterEach(() => {
  for (const mode of tabs.splice(0)) mode.resetOfflineMode();
  Reflect.deleteProperty(navigator, "locks");
  vi.useRealTimers();
});

test("a tab that leads after the offline one closed goes online once Kumbu² answers it", async () => {
  // The first tab went offline and leads the mode.
  const first = await openTab();
  tabs.push(first.mode);
  first.mode.useOfflineMode.getState().failed();
  await vi.waitFor(() => expect(first.mode.useOfflineMode.getState().offline).toBe(true));

  // A second tab opens on the sign-in page and hears that the mode is offline.
  const second = await openTab();
  tabs.push(second.mode);
  second.mode.useOfflineMode.getState().signInShown(true);
  await vi.waitFor(() => expect(second.mode.useOfflineMode.getState().phase).toBe("offline"));

  // The first tab closes; the second leads now, from the state it heard.
  first.mode.resetOfflineMode();
  tabs.shift();
  await vi.advanceTimersByTimeAsync(HOLD_MS);

  // Kumbu² answers the second tab, which never failed a request itself: nobody is signed in, so that is enough.
  second.mode.useOfflineMode.getState().reached();
  await vi.advanceTimersByTimeAsync(HOLD_MS);
  await vi.waitFor(() => expect(second.mode.useOfflineMode.getState()).toMatchObject({ offline: false, phase: "online" }));
});
