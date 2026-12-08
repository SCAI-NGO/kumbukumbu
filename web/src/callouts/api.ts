// SPDX-License-Identifier: AGPL-3.0-or-later
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api, call } from "../api/client";

// The Callouts window's JSON, as `CalloutsApi` answers it. Kept here until the generated schema has it.

/** A callout, `line` 1-based; `writer` the user who last wrote its note in a shared vault, when that isn't the viewer;
 * `heading` the heading it stands under, if any (a discovery's hypothesis); `mentionsYou` whether a comment's title or
 * body mentions the viewer by one of her own names in that vault (teamwork design §1.3). */
export type CalloutItem = {
  path: string;
  line: number;
  type: string;
  fold: "" | "+" | "-";
  title: string;
  writer: string | null;
  heading: string | null;
  mentionsYou: boolean;
};

/** The callouts asked for, by note (most recently written first) and line; `near` the lines that lack their '>';
 * `types` the count of every type, whatever was asked; `more` how many were left out. */
export type CalloutsView = { callouts: CalloutItem[]; near: CalloutItem[]; types: Record<string, number>; more: number };

type Init = { params: { query: Record<string, string | string[]> } };
const untyped = api as unknown as { GET<T>(url: string, init: Init): Promise<{ data?: T; error?: unknown; response: Response }> };

/**
 * The callouts of every vault the session shows, of every type: the page offers the types as chips (UX package spec
 * §11.12). `openOnly` leaves the answered questions out. While it changes, the rows shown stay until the next ones come.
 */
export function useCallouts(openOnly: boolean, enabled: boolean) {
  const state = openOnly ? "open" : "all";
  return useQuery({
    queryKey: ["callouts", state],
    queryFn: () => call(untyped.GET<CalloutsView>("/api/callouts", { params: { query: { state } } })),
    placeholderData: keepPreviousData,
    retry: false,
    enabled,
  });
}

/**
 * The people the viewer may mention in `vault`'s comments, as chips (teamwork design §1.3): the owner is offered her
 * members by her labels for them, a member the owner; nobody in a vault that isn't shared.
 */
export function useMentions(vault: string) {
  return useQuery({
    queryKey: ["mentions", vault],
    queryFn: () => call(api.GET("/api/vaults/{vault}/mentions", { params: { path: { vault } } })),
    staleTime: 60_000,
    retry: false,
  });
}
