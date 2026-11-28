// SPDX-License-Identifier: AGPL-3.0-or-later
// Which requests are a person's: only those count as the session's use on the server, which keeps a session and its
// password window going. A request is a person's when it starts shortly after their own input in this tab (or the
// page's load): told apart by when it starts, not by where, so no read a person makes goes unmarked for a call site
// that forgot to say so. Refetches on reconnect, on focus or on an interval start without any input.

/** Sent on a request that started shortly after the person's own input. */
export const USE_HEADER = "Kumbu-Use";
/** Sent on a request the app makes by itself, which never counts as use, whenever it starts. */
export const BACKGROUND_HEADER = "Kumbu-Background";
export const background = { [BACKGROUND_HEADER]: "1" } as const;

/**
 * How long after the last input a request still counts as the person's: a click may first load a lazy part of the
 * app over a slow network, and then ask.
 */
export const USE_MS = 30_000;

/** Where the app's own reload leaves the time of the last input for the load it makes. */
const CARRIED = "kumbu.lastUse";

/** A load is a person's (an address, a link, a reload), unless the app reloaded by itself. */
function atLoad(): number {
  try {
    const carried = sessionStorage.getItem(CARRIED);
    sessionStorage.removeItem(CARRIED);
    if (carried !== null && Number.isFinite(Number(carried))) return Number(carried);
  } catch {
    // Storage blocked: the app's own reload can't have left anything.
  }
  return Date.now();
}

let lastUse = atLoad();

/** An event of the person's: only the browser's own (`isTrusted`), never one a script dispatched. */
export function noteInput(e: Event) {
  if (e.isTrusted) lastUse = Date.now();
}

/** Whether a request starting now is the person's. */
export const inUse = () => Date.now() - lastUse <= USE_MS;

/** The headers of a request sent past the API client, as the client sets them. */
export const mark = (): Record<string, string> => (inUse() ? { [USE_HEADER]: "1" } : {});

/** Before a reload the app makes by itself: the load after it starts with the person's last input, not anew. */
export function keepUseAcrossReload() {
  try {
    sessionStorage.setItem(CARRIED, String(lastUse));
  } catch {
    // Storage blocked: the load after the reload counts as the person's.
  }
}

if (typeof window !== "undefined") {
  for (const type of ["pointerdown", "keydown", "touchstart", "popstate"]) window.addEventListener(type, noteInput, { capture: true, passive: true });
}
