// SPDX-License-Identifier: AGPL-3.0-or-later
// The offline mode (offline mode design §3, §3a "The bar and the mark"): when the app reads from the copy on this
// device, and when it may go back to the server. Offline only after a failed request with the socket down
// (`navigator.onLine` is at most a hint, which the host may pass as a failure); online only once the socket is back
// (with nobody signed in, once Kumbu² answers) and every change made offline has uploaded, so the app never shows
// the server's older text right after reconnecting.
// A mode, once entered, holds at least HOLD_MS: a connection that switches more often is broken anyway, and the bar
// should not mirror its noise. The hold delays the mode only; the count of changes waiting follows at once.
import type { CameBack, Clock } from "../engine/ports";

export const HOLD_MS = 15_000;

/**
 * A conflict copy the engines made: Kumbu²'s version kept the path, this device's went beside it. With `came`, a note
 * that came back after a trash met an edit, without a copy: `copy` is the note itself.
 */
export interface Conflict { vault: string; original: string; copy: string; came?: CameBack; }

export interface ModeState {
  /** The app reads from the copy on this device: while away, and after it until the uploads are through. */
  offline: boolean;
  /**
   * online; offline: away; uploading: back, changes still uploading; signIn: back, with changes waiting but no
   * session (it ended, or nobody is signed in): they upload once the person signs in again.
   */
  phase: "online" | "offline" | "uploading" | "signIn";
  /** Changes made here that Kumbu² doesn't have yet, across the copy's vaults. */
  waiting: number;
  /** Back online after uploading this many changes: the done line, until the host or the person puts it away. */
  done: { uploaded: number } | null;
  /** Conflict copies made since the person last looked: they stay until seen (§3a). */
  conflicts: Conflict[];
}

export type ModeInput =
  /** A request couldn't reach Kumbu² (no network, a 502/503/504 from a gateway on the way, not Kumbu²'s own answer). */
  | { type: "failed" }
  /** A request reached Kumbu² again after a failure. */
  | { type: "reached" }
  /**
   * The host's heartbeat got no answer: a failed request, and every tab's socket counts as down until one opens again
   * or a request reaches Kumbu². A socket in a background tab may not hear of a network gone quietly for minutes.
   */
  | { type: "lost" }
  /** A tab's sync socket opened or closed. */
  | { type: "socket"; tab: string; up: boolean }
  /** A tab closed. */
  | { type: "gone"; tab: string }
  | { type: "waiting"; count: number }
  /** A request answered 401: Kumbu² is reachable, the session isn't. */
  | { type: "sessionLost" }
  | { type: "signedIn" }
  /**
   * What a tab knows of its own session: "nobody" only where that is known (the sign-in page is shown), "signedIn"
   * offline too, "unknown" otherwise (a page still asking for its session).
   */
  | { type: "session"; tab: string; state: SessionKnown }
  | { type: "conflict"; conflict: Conflict }
  /** The done line's time is up, or the person dismissed it, or opened the conflicts. */
  | { type: "seen" }
  /**
   * The copy locked or went, or the session ended or changed hands: what the mode knows of that person (the conflict
   * copies' paths, the done line, the count waiting) is not the next person's to see.
   */
  | { type: "forget" };

export type SessionKnown = "nobody" | "signedIn" | "unknown";

export const initialMode: ModeState = { offline: false, phase: "online", waiting: 0, done: null, conflicts: [] };

export class ModeMachine {
  private state: ModeState;
  private readonly sockets = new Set<string>();
  /** Sockets a missed heartbeat took out of the count: an answer from Kumbu² counts them again, as they may never close. */
  private readonly suspended = new Set<string>();
  /** A request failed and none has reached Kumbu² since. */
  private failing = false;
  private sessionLost = false;
  private readonly sessions = new Map<string, SessionKnown>();
  /** When the mode last switched; a start counts as none, so an app opened offline is offline at once. */
  private since = -Infinity;
  /** The most changes waiting while offline: what the done line says uploaded. */
  private peak = 0;
  private timer: unknown = null;

  constructor(private readonly clock: Clock, private readonly onState: (s: ModeState) => void, from: ModeState = initialMode) {
    this.state = from;
    this.failing = from.offline;
    this.peak = from.waiting;
  }

  get current(): ModeState { return this.state; }

  apply(input: ModeInput): void {
    switch (input.type) {
      case "failed": this.failing = true; break;
      case "reached":
        this.failing = false;
        for (const tab of this.suspended) this.sockets.add(tab);
        this.suspended.clear();
        break;
      case "lost":
        this.failing = true;
        for (const tab of this.sockets) this.suspended.add(tab);
        this.sockets.clear();
        break;
      case "socket":
        this.suspended.delete(input.tab);
        if (input.up) {
          this.sockets.add(input.tab);
          this.failing = false;
        } else {
          this.sockets.delete(input.tab);
        }
        break;
      case "gone":
        this.sockets.delete(input.tab);
        this.suspended.delete(input.tab);
        this.sessions.delete(input.tab);
        break;
      case "waiting":
        this.state = { ...this.state, waiting: input.count };
        if (this.state.offline) this.peak = Math.max(this.peak, input.count);
        break;
      case "sessionLost": this.sessionLost = true; break;
      case "signedIn": this.sessionLost = false; break;
      case "session": this.sessions.set(input.tab, input.state); break;
      case "conflict": this.state = { ...this.state, conflicts: [...this.state.conflicts, input.conflict] }; break;
      case "seen": this.state = { ...this.state, done: null, conflicts: [] }; break;
      case "forget":
        this.state = { ...this.state, waiting: 0, done: null, conflicts: [] };
        this.peak = 0;
        break;
    }
    this.evaluate();
  }

  stop(): void {
    if (this.timer !== null) this.clock.clearTimeout(this.timer);
    this.timer = null;
  }

  private evaluate(): void {
    const up = this.sockets.size > 0;
    // A 401 came from Kumbu², so it is reachable; with nothing waiting the host's usual sign-in takes over. With
    // nobody signed in no socket can come, so an answer is enough; one tab on the sign-in page doesn't lift the socket
    // rule of a signed-in one, as the mode is shared.
    const known = [...this.sessions.values()];
    const nobody = known.includes("nobody") && !known.includes("signedIn") && !this.failing;
    const reachable = up || this.sessionLost || nobody;
    const want = this.state.offline ? !(reachable && this.state.waiting === 0) : this.failing && !up;
    if (want !== this.state.offline) {
      const left = this.since + HOLD_MS - this.clock.now();
      if (left > 0) {
        if (this.timer === null) this.timer = this.clock.setTimeout(() => { this.timer = null; this.evaluate(); }, left);
      } else {
        this.since = this.clock.now();
        if (want) {
          this.peak = this.state.waiting;
          this.state = { ...this.state, offline: true, done: null };
        } else {
          this.state = { ...this.state, offline: false, done: this.peak > 0 ? { uploaded: this.peak } : null };
          this.peak = 0;
        }
      }
    }
    const phase: ModeState["phase"] = !this.state.offline ? "online"
      : (this.sessionLost || nobody) && this.state.waiting > 0 ? "signIn"
      : reachable ? "uploading" : "offline";
    this.state = { ...this.state, phase };
    this.onState(this.state);
  }
}
