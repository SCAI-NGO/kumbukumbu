// SPDX-License-Identifier: AGPL-3.0-or-later
// Asked once per provider before text leaves the server on the server's key (ADR 0228): what is asked, and what goes on after
// the yes. Kept outside the dialog, so that a run's catch can ask; `OutsideNotice` shows it.
import { create } from "zustand";
import { HttpError } from "../api/client";

export type Leaving = "note" | "picture" | "pdf" | "read" | "dictate";

export interface Asked {
  /** The provider's id, as the server names it (`mistral`). */
  provider: string;
  /** What is about to go there. */
  what: Leaving;
  /** What goes on once she says yes; "Not now" drops it. */
  then(): void;
}

export const useAsked = create<{ asked: Asked | null }>(() => ({ asked: null }));

export const askFirst = (asked: Asked) => useAsked.setState({ asked });
export const endAsking = () => useAsked.setState({ asked: null });

/** Asks and answers true where `e` is the server holding an AI action back until she was told of its provider. */
export function askIfUntold(e: unknown, what: Leaving, then: () => void): boolean {
  if (!(e instanceof HttpError) || e.code !== "ai-provider-untold" || !e.type) return false;
  askFirst({ provider: e.type, what, then });
  return true;
}
