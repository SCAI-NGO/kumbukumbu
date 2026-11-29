// SPDX-License-Identifier: AGPL-3.0-or-later
import type { CalloutState } from "./api";

/** The types and status the person last chose, per device as the tree's sort is (callouts and tour design §2a.3). */
export type CalloutChoice = { types: string[]; state: CalloutState };

const key = "kumbu.callouts";

/** The first time: open questions (the maintainer). */
export const firstChoice: CalloutChoice = { types: ["question"], state: "open" };

const states: readonly CalloutState[] = ["open", "answered", "all"];

export function readChoice(): CalloutChoice {
  try {
    const stored = JSON.parse(localStorage.getItem(key) ?? "null") as Partial<CalloutChoice> | null;
    if (!stored || !Array.isArray(stored.types) || !states.includes(stored.state as CalloutState)) return firstChoice;
    return { types: stored.types.filter((t): t is string => typeof t === "string"), state: stored.state as CalloutState };
  } catch {
    return firstChoice;
  }
}

export function keepChoice(choice: CalloutChoice) {
  try {
    localStorage.setItem(key, JSON.stringify(choice));
  } catch {
    // Storage refused (a private window): the choice lasts as long as the page.
  }
}
