import "@testing-library/jest-dom/vitest";
import { configure, getConfig } from "@testing-library/react";
import * as React from "react";
import { afterEach } from "vitest";
import "./i18n/i18n";
import { resetOfflineMode } from "./offline/mode";
import { forgetAccountSync } from "./settings/account";
import { startOver } from "./shell/lastNote";

// React Router builds a Request with an AbortSignal for every navigation. Under jsdom that signal is jsdom's,
// which Node's own Request refuses; tests never abort a request, so the signal is dropped.
const NodeRequest = globalThis.Request;
globalThis.Request = class extends NodeRequest {
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    super(input, init?.signal ? { ...init, signal: undefined } : init);
  }
};

// Node 25+ has its own localStorage and sessionStorage globals, which shadow jsdom's (and lack `length` and
// `key` without --localstorage-file); the tests mean the browser's.
const { window: dom } = (globalThis as unknown as { jsdom: { window: Window } }).jsdom;
for (const name of ["localStorage", "sessionStorage"] as const) {
  Object.defineProperty(globalThis, name, { value: dom[name], configurable: true, writable: true });
}

// jsdom's WebSocket would try to reach a server: without one, the shell's sync socket stays down and the version
// poll runs, as in a browser that lost its socket. Tests of the socket stub a fake with vi.stubGlobal, which their
// vi.unstubAllGlobals() takes away again.
Object.defineProperty(globalThis, "WebSocket", { value: undefined, configurable: true, writable: true });

// No server answers in the tests. A request a test didn't stub (often one still on its way from the test before)
// fails as a bug would, not as a lost network: Node's fetch would fail with a TypeError, the offline mode's signal.
globalThis.fetch = () => Promise.reject(new Error("No server in the tests: stub fetch."));

// user-event sends the focus events of an element's focus() through act() (Testing Library's eventWrapper). A dialog
// focuses its first control in an effect; when that effect runs in the tail of an awaited act(), as React flushes
// what is left (act's queue still open, its depth back to 0), a new act() flushes that queue from inside React's own
// work: "Should not already be working", and the error boundary remounts the page, the dialog gone. With a queue
// open the event runs as it is, and the act that owns the queue flushes what it schedules; inside a nested act() that
// is what React does anyway.
const reactInternals = (React as unknown as { __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { actQueue: unknown[] | null } })
  .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
const actWrapped = getConfig().eventWrapper;
configure({ eventWrapper: (event) => (reactInternals.actQueue !== null ? event() : actWrapped(event)) });

// The last note a test opened would open on start in the next one, and each test is a new page load.
afterEach(() => {
  startOver();
  // A request a test left unanswered would leave the next test offline.
  resetOfflineMode();
  // Each test is a new page: its account's settings are read again.
  forgetAccountSync();
  for (const key of Object.keys(localStorage)) if (key.startsWith("kumbu.settings.pending.")) localStorage.removeItem(key);
  for (const key of Object.keys(localStorage)) if (key.startsWith("kumbu.lastNote.")) localStorage.removeItem(key);
});

// jsdom lays nothing out: CodeMirror, Write mode's editor, measures text ranges, which here have no boxes.
Range.prototype.getClientRects ??= () => Object.assign([], { item: () => null }) as unknown as DOMRectList;
Range.prototype.getBoundingClientRect ??= () => new DOMRect();
