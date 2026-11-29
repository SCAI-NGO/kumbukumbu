// SPDX-License-Identifier: AGPL-3.0-or-later
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api, call } from "../api/client";

// The Callouts window's JSON, as `CalloutsApi` answers it. Kept here until the generated schema has it.

/** A callout, `line` 1-based; `writer` the user who last wrote its note in a shared vault, when that isn't the viewer. */
export type CalloutItem = { path: string; line: number; type: string; fold: "" | "+" | "-"; title: string; writer: string | null };

/** The callouts asked for, by note (most recently written first) and line; `near` the lines that lack their '>';
 * `types` the count of every type, whatever was asked; `more` how many were left out. */
export type CalloutsView = { callouts: CalloutItem[]; near: CalloutItem[]; types: Record<string, number>; more: number };

/** Not answered, Answered or Both: for questions only. */
export type CalloutState = "open" | "answered" | "all";

type Init = { params: { query: Record<string, string | string[]> } };
const untyped = api as unknown as { GET<T>(url: string, init: Init): Promise<{ data?: T; error?: unknown; response: Response }> };

/** The callouts of every vault the session shows; while the filter changes, the rows shown stay until the next ones come. */
export function useCallouts(types: string[], state: CalloutState, enabled: boolean) {
  const query: Record<string, string | string[]> = { state };
  if (types.length) query.type = types;
  return useQuery({
    queryKey: ["callouts", types, state],
    queryFn: () => call(untyped.GET<CalloutsView>("/api/callouts", { params: { query } })),
    placeholderData: keepPreviousData,
    retry: false,
    enabled,
  });
}
