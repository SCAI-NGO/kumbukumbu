// SPDX-License-Identifier: AGPL-3.0-or-later
// AI actions, block 1 (AI actions spec, API between server and web app): what the server offers, the person's keys and
// settings, and a run's stream. The types are written here by hand: schema.d.ts is generated from a running server and
// is behind openapi-typescript's, so it isn't regenerated for these few endpoints.
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { Client } from "openapi-fetch";
import { api, call, HttpError } from "../api/client";

export type AiLevel = "quick" | "balanced" | "thorough";
export type AiAction = "proofread" | "fair-copy" | "summary" | "translate";
export type AiMode = "replace" | "insert" | "new";
export type AiStop = "end_turn" | "max_tokens" | "refusal";
export type AiErrorKind = "key" | "rate" | "too-long" | "unavailable";

export const levels: readonly AiLevel[] = ["quick", "balanced", "thorough"];
export const actions: readonly AiAction[] = ["proofread", "fair-copy", "summary", "translate"];

/** What Accept does with each action's result (spec §3). */
export const modeOf = (action: AiAction): AiMode => (action === "summary" ? "insert" : action === "translate" ? "new" : "replace");

/** The level an action runs with until it is run with another (spec §4). */
const defaultLevels: Record<AiAction, AiLevel> = { proofread: "quick", "fair-copy": "balanced", summary: "balanced", translate: "balanced" };

export interface AiModel {
  /** `provider/model`, as a level stores it. */
  id: string;
  name: string;
  efforts: string[];
}
export interface AiProvider {
  id: string;
  name: string;
  keyUrl: string;
  models: AiModel[];
}
export interface LevelChoice {
  model: string;
  effort: string;
}
export type Levels = Record<AiLevel, LevelChoice>;
export interface GlossaryRow {
  term: string;
  note: string;
}
export interface AiInfo {
  providers: AiProvider[];
  keys: { provider: string; last4: string }[];
  levels: Levels;
  defaults: Levels;
  remembered: Partial<Record<AiAction, AiLevel>>;
  targets: string[];
  glossary: GlossaryRow[];
}
export interface RunBody {
  vault: string;
  path: string;
  version: string;
  action: AiAction;
  level: AiLevel;
  target: string | null;
}

/** One line of a run's answer. */
export type Frame =
  | { t: "start"; level: AiLevel; model: string; effort: string; mode: AiMode }
  | { t: "thinking" }
  | { t: "text"; d: string }
  | { t: "done"; stop: AiStop; in: number; out: number }
  | { t: "error"; kind: AiErrorKind };

type Answer<T> = { headers: Record<string, unknown>; content: { "application/json": T } };
type NoContent = { headers: Record<string, unknown>; content?: never };
type Refused = Answer<{ error: string }>;
type NoParameters = { query?: never; header?: never; path?: never; cookie?: never };
type ProviderParameter = { query?: never; header?: never; path: { provider: string }; cookie?: never };
type Responses<Ok> = { 200: Ok; 204: NoContent; default: Refused };
type Operation<P, Body, Ok> = { parameters: P; requestBody: { content: { "application/json": Body } }; responses: Responses<Ok> };
type Bodiless<P, Ok> = { parameters: P; requestBody?: never; responses: Responses<Ok> };

interface AiPaths {
  "/api/ai": { parameters: NoParameters; get: Bodiless<NoParameters, Answer<AiInfo>> };
  "/api/ai/keys/{provider}": {
    parameters: ProviderParameter;
    put: Operation<ProviderParameter, { key: string }, NoContent>;
    delete: Bodiless<ProviderParameter, NoContent>;
  };
  "/api/ai/settings": { parameters: NoParameters; put: Operation<NoParameters, { levels?: Levels; glossary?: GlossaryRow[] }, NoContent> };
  "/api/ai/run": { parameters: NoParameters; post: Operation<NoParameters, RunBody, Answer<unknown>> };
}

// The app's client, its middleware with it (the session's end, the password window, the version watch).
const aiApi = api as unknown as Client<AiPaths>;

/**
 * AI actions as this server offers them, with the person's keys and settings; null while it doesn't (404), and then
 * the robot stays and no LLM tab shows. Kept for the session: the person's own changes set it.
 */
export const useAi = () =>
  useQuery({
    queryKey: ["ai"],
    queryFn: async (): Promise<AiInfo | null> => {
      try {
        return await call(aiApi.GET("/api/ai"));
      } catch (e) {
        if (e instanceof HttpError && e.status === 404) return null;
        throw e;
      }
    },
    staleTime: Infinity,
    retry: false,
  });

/** The level `action` runs with: the one last used, else its default. */
export const levelOf = (info: AiInfo, action: AiAction): AiLevel => info.remembered[action] ?? defaultLevels[action];

/** The model a level runs with, by its display name, if the server still lists it. */
export const modelOf = (info: AiInfo, id: string): AiModel | undefined => info.providers.flatMap((p) => p.models).find((m) => m.id === id);

/**
 * What a run just started changes of the settings, as the server records it: the level becomes the action's, a
 * Translate target the most recent of at most 8.
 */
export function remember(queryClient: QueryClient, action: AiAction, level: AiLevel, target: string | null) {
  queryClient.setQueryData<AiInfo | null>(["ai"], (info) => {
    if (!info) return info;
    const targets = target === null ? info.targets : [target, ...info.targets.filter((t) => t.toLowerCase() !== target.toLowerCase())].slice(0, 8);
    return { ...info, remembered: { ...info.remembered, [action]: level }, targets };
  });
}

/** Saves a key for `provider`; the server checks it with the provider first and refuses one it won't take. */
export function useSaveAiKey() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ provider, key }: { provider: string; key: string }) => call(aiApi.PUT("/api/ai/keys/{provider}", { params: { path: { provider } }, body: { key } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["ai"] }),
  });
}

export function useRemoveAiKey() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (provider: string) => call(aiApi.DELETE("/api/ai/keys/{provider}", { params: { path: { provider } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["ai"] }),
  });
}

/** Saves the levels or the personal glossary, each replaced whole. */
export function useSaveAiSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { levels?: Levels; glossary?: GlossaryRow[] }) => call(aiApi.PUT("/api/ai/settings", { body })),
    onSuccess: (_, body) => {
      queryClient.setQueryData<AiInfo | null>(["ai"], (info) => info && { ...info, ...body });
      return queryClient.invalidateQueries({ queryKey: ["ai"] });
    },
  });
}

const levelSet = new Set<string>(levels);
const modes = new Set(["replace", "insert", "new"]);
const stops = new Set(["end_turn", "max_tokens", "refusal"]);
const kinds = new Set(["key", "rate", "too-long", "unavailable"]);

/** A line of the answer as a frame, or null for one this app doesn't know (a later server's) or can't read. */
function frameOf(line: string): Frame | null {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const f = value as Record<string, unknown>;
  const text = (v: unknown) => typeof v === "string";
  switch (f.t) {
    case "start":
      return text(f.level) && levelSet.has(f.level as string) && text(f.model) && text(f.effort) && text(f.mode) && modes.has(f.mode as string)
        ? { t: "start", level: f.level as AiLevel, model: f.model as string, effort: f.effort as string, mode: f.mode as AiMode }
        : null;
    case "thinking":
      return { t: "thinking" };
    case "text":
      return text(f.d) ? { t: "text", d: f.d as string } : null;
    case "done":
      return text(f.stop) && stops.has(f.stop as string) ? { t: "done", stop: f.stop as AiStop, in: Number(f.in) || 0, out: Number(f.out) || 0 } : null;
    case "error":
      return { t: "error", kind: text(f.kind) && kinds.has(f.kind as string) ? (f.kind as AiErrorKind) : "unavailable" };
    default:
      return null;
  }
}

/** The frames of an NDJSON stream as they arrive: a line may come split over chunks, and a chunk hold several. */
export async function* readFrames(stream: ReadableStream<Uint8Array>): AsyncGenerator<Frame> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let rest = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      rest += done ? decoder.decode() : decoder.decode(value, { stream: true });
      const lines = rest.split("\n");
      rest = done ? "" : lines.pop()!;
      for (const line of lines) {
        const frame = line.trim() ? frameOf(line) : null;
        if (frame) yield frame;
      }
      if (done) return;
    }
  } finally {
    // Left early (a stop, an error frame): the answer is closed, which cancels the run on the server.
    void reader.cancel().catch(() => {});
  }
}

/**
 * Starts a run and yields its frames as they arrive. A refusal before the stream (403, 409, 413, 429) throws an
 * HttpError with the server's sentence; aborting `signal` ends the answer, and with it the run on the server.
 */
export async function* runAction(body: RunBody, signal: AbortSignal): AsyncGenerator<Frame> {
  const stream = await call(aiApi.POST("/api/ai/run", { body, parseAs: "stream", signal }));
  if (stream instanceof ReadableStream) yield* readFrames(stream as ReadableStream<Uint8Array>);
}
