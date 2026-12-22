// SPDX-License-Identifier: AGPL-3.0-or-later
// AI actions (AI actions spec, API between server and web app): what the server offers, the person's keys, settings and
// custom prompts, and a run's stream. The types are written here by hand: schema.d.ts is generated from a running server and
// is behind openapi-typescript's, so it isn't regenerated for these few endpoints.
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { Client } from "openapi-fetch";
import { api, call, HttpError } from "../api/client";
import { inVault, vaultOf } from "../api/paths";
import type { PriceGroup } from "../providers/api";

export type AiLevel = "quick" | "balanced" | "thorough";
export type AiAction = "proofread" | "fair-copy" | "summary" | "translate";
/** What a run is: a built-in action, or a custom prompt (spec §6). */
export type AiRunAction = AiAction | "prompt";
export type AiMode = "replace" | "insert" | "new" | "show";
export type AiStop = "end_turn" | "max_tokens" | "refusal";
export type AiErrorKind = "key" | "rate" | "too-long" | "unavailable" | "timeout" | "no-pictures";

export const levels: readonly AiLevel[] = ["quick", "balanced", "thorough"];
export const actions: readonly AiAction[] = ["proofread", "fair-copy", "summary", "translate"];
export const modes: readonly AiMode[] = ["new", "replace", "insert", "show"];

/** What Accept does with each action's result (spec §3). */
export const modeOf = (action: AiAction): AiMode => (action === "summary" ? "insert" : action === "translate" ? "new" : "replace");

/** The level an action runs with until it is run with another (spec §4). */
const defaultLevels: Record<AiAction, AiLevel> = { proofread: "quick", "fair-copy": "balanced", summary: "balanced", translate: "balanced" };

/** An upstream this server offers; `shared`: the operator's key serves everyone (more AI providers spec §2.4). */
export interface AiUpstream {
  id: string;
  name: string;
  keyUrl: string;
  shared: boolean;
  /** Whether the person may add a key of their own for it (the admin allows own keys for its type). */
  ownKey: boolean;
}
/** Why an upstream's models couldn't be listed: its key was refused, or it couldn't be reached. */
export type AiProblem = "key" | "unavailable";
/**
 * A connected upstream, in the person's order (§2.2): switched on or not, their own key's last four characters (null
 * where only the server's shared key serves it), and why its models couldn't be listed.
 */
export interface AiConnected {
  id: string;
  on: boolean;
  last4: string | null;
  problem: AiProblem | null;
}
/** A model the person can use, from the first upstream in their order that offers it. */
export interface AiModel {
  /** The canonical id, maker included (`anthropic/claude-sonnet-5-5`), as a pin stores it. */
  id: string;
  name: string;
  creator: string;
  upstream: string;
  /** The efforts it takes; none: it takes none. */
  efforts: string[];
  scores: Partial<Record<AiLevel, number>>;
}
/** A level pinned to a model and an effort (null for a model that takes none). */
export interface LevelPin {
  model: string;
  effort: string | null;
}
/** A level left out is Auto (§4). */
export type Pins = Partial<Record<AiLevel, LevelPin>>;
/** What a level resolves to: the model, its upstream and effort, whether pinned; or, with no model, why there is none. */
export interface Resolved {
  model: string | null;
  name: string | null;
  upstream: string | null;
  upstreamName: string | null;
  effort: string | null;
  pinned: boolean;
  reason: string | null;
}
/** A vault's personal override of a level (§5): `{auto: true}`, or `{pin}`; a level without one inherits. */
export interface LevelOverride {
  auto?: boolean;
  pin?: LevelPin | null;
}
export type Overrides = Partial<Record<AiLevel, LevelOverride>>;
export interface GlossaryRow {
  term: string;
  note: string;
}
export interface AiInfo {
  upstreams: AiUpstream[];
  connected: AiConnected[];
  models: AiModel[];
  pins: Pins;
  /** Outside any vault: the base configuration, no vault's override or adult filter. */
  resolved: Record<AiLevel, Resolved>;
  /** The same among the models that read pictures, for the actions on files; none from a server without them. */
  resolvedVision?: Record<AiLevel, Resolved>;
  /** The server's adult mode (§6.1): off, adult vaults have no AI actions. */
  adultMode: boolean;
  /** By action, a saved prompt's under `prompt:<path>`. */
  remembered: Partial<Record<string, AiLevel>>;
  targets: string[];
  glossary: GlossaryRow[];
  /** The paths of the saved prompts run last, most recent first. */
  recentPrompts?: string[];
  /** This month's tokens on the server's keys (the person's and everyone's); null where no server key serves them. */
  budget?: AiBudget | null;
  /** The price group the server's keys reach; null: every model. */
  maxGroup?: PriceGroup | null;
}
/** Tokens used and allowed this month; an allowance of null is no limit. The server writes numbers; the type stays tolerant of strings. */
export interface AiBudget {
  used: number | string;
  allowed: number | string | null;
  poolUsed: number | string;
  poolAllowed: number | string | null;
}
/** A vault's AI setup for the person: its adult mark and whether they may set it, their overrides, what each level resolves to there. */
export interface AiVault {
  adult: boolean;
  canMarkAdult: boolean;
  overrides: Overrides;
  resolved: Record<AiLevel, Resolved>;
  /** The same among the models that read pictures. */
  resolvedVision?: Record<AiLevel, Resolved>;
  /** What its owner lets AI actions use there (ADR 0214), for everyone; null for no limit. */
  policy: AiPolicy | null;
  /** Everything a policy can name. */
  providers: Choice[];
  makers: Choice[];
}
export interface Choice {
  id: string;
  name: string;
}
/** The allowed providers and model makers, by id; a list left out or null is no limit, and none is empty. */
export interface AiPolicy {
  providers?: string[] | null;
  makers?: string[] | null;
}
/** A saved prompt (spec §6.1): a note in `Prompts/` of one of the person's vaults, or of one shared with her. */
export interface AiPrompt {
  path: string;
  name: string;
  text: string;
  mode: AiMode;
  level: AiLevel;
  version: string;
  /** Why it can't run (an unknown mode or level, say), or null. */
  problem: string | null;
  /** Whether its vault is shared with the person. */
  shared: boolean;
  /** Null where only she could ever change it; else whether she accepted it as it is, and until then its text is "" (ADR 0213). */
  acceptance: PromptAcceptance | null;
  /** Who last changed it, for one that has to be accepted. */
  changedBy: string | null;
  /** What each level resolves to for it on a note of the vault asked for, where its own vault's rules hold as well; else null. */
  resolved: Record<AiLevel, Resolved> | null;
}
export type PromptAcceptance = "new" | "changed" | "accepted";
/** What is accepted: the prompt's note as it is stored, and the text accepted before it, if another and still kept. */
export interface AcceptanceView {
  path: string;
  text: string;
  before: string | null;
  acceptance: PromptAcceptance;
  changedBy: string;
}
/** A note the vault's glossary or fixed translations come from (spec §5.1), with what it gave or why it gave none. */
export interface GlossarySource {
  path: string;
  kind: "glossary" | "translations";
  count: number;
  problem: string | null;
  /** The translation columns; none for a glossary. */
  targets: string[];
  /** Each the term, then its note (a glossary) or one entry per target, null where empty. */
  rows: (string | null)[][];
}
/** The prompt a run names: a saved one by its path, or one as the editor holds it, run once unsaved. */
/** A saved prompt by its path, or an unsaved text, with the path of the saved one it was edited from, whose rules hold for it. */
export type PromptRef = { path: string } | { path?: string; text: string; mode: AiMode };
/** A note linked from the one an action runs on; left out as Not for AI, or because the link (then `path`) could mean several notes. */
export interface AiLinkedNote {
  path: string;
  version: string | null;
  /** The characters of its body. */
  size: number;
  leftOut: "not-for-ai" | "ambiguous" | null;
}
/** The linked notes in the order of the note's text, and what one run takes of them. */
export interface AiLinks {
  notes: AiLinkedNote[];
  maxNotes: number;
  maxCharacters: number;
}
/** A linked note a run takes along, at the version it was listed at. */
export type LinkRef = { path: string; version: string };
export interface RunBody {
  vault: string;
  path: string;
  version: string;
  action: AiRunAction;
  level: AiLevel;
  target: string | null;
  prompt?: PromptRef;
  /** The range of the note at `version` to run on, in UTF-16 offsets; left out, the whole body. */
  selection?: { from: number; to: number };
  /** Linked notes that go along as context; never with a selection. */
  links?: LinkRef[];
}
/** A picture to describe, at the version shown, in the interface's language: a picture has none of its own. */
export interface DescribeBody {
  vault: string;
  path: string;
  version: string;
  level: AiLevel;
  language: string;
}
/** A vault's AI setup to save; what is left out stays. The policy is replaced whole: without either list it is lifted. */
export interface VaultBody {
  adult?: boolean;
  overrides?: Overrides;
  /** `was`: the policy it replaces, as read; refused with 409 if another is stored by now. */
  policy?: AiPolicy & { was: AiPolicy | null };
}
export interface AiSettingsBody {
  /** Replaced whole; a level left out is Auto. */
  pins?: Pins;
  /** Every connected upstream once, in the new order, with its switch. */
  upstreams?: { id: string; on: boolean }[];
  glossary?: GlossaryRow[];
  /** Remembered levels to drop: a saved prompt's, so its saved level counts again. */
  forget?: string[];
}

/** One line of a run's answer. */
export type Frame =
  | { t: "start"; level: AiLevel; model: string; upstream: string | null; effort: string | null; mode: AiMode; name?: string }
  /** `n`: the characters of reasoning so far, 0 where the upstream shows none. */
  | { t: "thinking"; n: number }
  | { t: "text"; d: string }
  | { t: "done"; stop: AiStop; in: number; out: number }
  | { t: "error"; kind: AiErrorKind };

export type Answer<T> = { headers: Record<string, unknown>; content: { "application/json": T } };
export type NoContent = { headers: Record<string, unknown>; content?: never };
type Refused = Answer<{ error: string }>;
export type NoParameters = { query?: never; header?: never; path?: never; cookie?: never };
type VaultQuery = { query: { vault: string }; header?: never; path?: never; cookie?: never };
type PathQuery = { query: { path: string }; header?: never; path?: never; cookie?: never };
type LinksQuery = { query: { vault: string; path: string; version: string }; header?: never; path?: never; cookie?: never };
type ProviderParameter = { query?: never; header?: never; path: { provider: string }; cookie?: never };
type VaultParameter = { query?: never; header?: never; path: { vault: string }; cookie?: never };
type Responses<Ok> = { 200: Ok; 204: NoContent; default: Refused };
export type Operation<P, Body, Ok> = { parameters: P; requestBody: { content: { "application/json": Body } }; responses: Responses<Ok> };
export type Bodiless<P, Ok> = { parameters: P; requestBody?: never; responses: Responses<Ok> };

interface AiPaths {
  "/api/ai": { parameters: NoParameters; get: Bodiless<NoParameters, Answer<AiInfo>> };
  "/api/ai/keys/{provider}": {
    parameters: ProviderParameter;
    put: Operation<ProviderParameter, { key: string }, NoContent>;
    delete: Bodiless<ProviderParameter, NoContent>;
  };
  "/api/ai/settings": { parameters: NoParameters; put: Operation<NoParameters, AiSettingsBody, NoContent> };
  "/api/ai/vaults/{vault}": {
    parameters: VaultParameter;
    get: Bodiless<VaultParameter, Answer<AiVault>>;
    put: Operation<VaultParameter, VaultBody, NoContent>;
  };
  "/api/ai/prompts": { parameters: VaultQuery; get: Bodiless<VaultQuery, Answer<AiPrompt[]>> };
  "/api/ai/prompts/acceptance": { parameters: PathQuery; get: Bodiless<PathQuery, Answer<AcceptanceView>> };
  "/api/ai/prompts/accept": { parameters: NoParameters; post: Operation<NoParameters, { path: string; text: string }, NoContent> };
  "/api/ai/links": { parameters: LinksQuery; get: Bodiless<LinksQuery, Answer<AiLinks>> };
  "/api/ai/glossary": { parameters: VaultQuery; get: Bodiless<VaultQuery, Answer<GlossarySource[]>> };
  "/api/ai/run": { parameters: NoParameters; post: Operation<NoParameters, RunBody, Answer<unknown>> };
  "/api/ai/describe": { parameters: NoParameters; post: Operation<NoParameters, DescribeBody, Answer<unknown>> };
}

// The app's client, its middleware with it (the session's end, the password window, the version watch).
const aiApi = api as unknown as Client<AiPaths>;

/**
 * AI actions as this server offers them, with the person's upstreams and settings; null while it doesn't (404), and then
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

/** The level a picture is described with: the one last used, else balanced. */
export const describeLevelOf = (info: AiInfo): AiLevel => info.remembered.describe ?? "balanced";

/** Whether any connected upstream is switched on: without one, the actions lead to Settings › External › LLM. */
export const connectedOn = (info: AiInfo) => info.connected.some((c) => c.on);

/** An upstream's display name, by its id. */
export const upstreamName = (info: AiInfo, id: string) => info.upstreams.find((u) => u.id === id)?.name ?? id;

/** The key a saved prompt's level is remembered under. */
export const promptKey = (path: string) => `prompt:${path}`;

/** The level a saved prompt runs with: the one last used, else its frontmatter's (spec §4). */
export const promptLevelOf = (info: AiInfo, prompt: AiPrompt): AiLevel => info.remembered[promptKey(prompt.path)] ?? prompt.level;

/**
 * What a run just started changes of the settings, as the server records it: the level becomes the action's (a saved
 * prompt's under its key, which also becomes the most recent prompt), a Translate target the most recent of at most 8.
 * An unsaved prompt changes nothing.
 */
export function remember(queryClient: QueryClient, action: AiRunAction | "describe", level: AiLevel, target: string | null, prompt: PromptRef | null = null) {
  queryClient.setQueryData<AiInfo | null>(["ai"], (info) => {
    if (!info) return info;
    if (action === "prompt") {
      if (!prompt || "text" in prompt) return info;
      const recentPrompts = [prompt.path, ...(info.recentPrompts ?? []).filter((p) => p !== prompt.path)].slice(0, 8);
      return { ...info, remembered: { ...info.remembered, [promptKey(prompt.path)]: level }, recentPrompts };
    }
    const targets = target === null ? info.targets : [target, ...info.targets.filter((t) => t.toLowerCase() !== target.toLowerCase())].slice(0, 8);
    return { ...info, remembered: { ...info.remembered, [action]: level }, targets };
  });
}

/**
 * The saved prompts of the person's own vaults, `vault` first (spec §6.2), and of those shared with her; asked only while `enabled`. Kept a minute:
 * the prompt sheet's own writes refresh it.
 */
export const usePrompts = (vault: string, enabled = true) =>
  useQuery({
    queryKey: ["aiPrompts", vault],
    queryFn: () => call(aiApi.GET("/api/ai/prompts", { params: { query: { vault } } })),
    staleTime: 60_000,
    enabled,
  });

/** A saved prompt as a run names it. */
export const savedPrompt = (prompt: AiPrompt) => ({ ref: { path: prompt.path }, name: prompt.name, mode: prompt.mode, unaccepted: unaccepted(prompt) });

/** Whether the person has to accept this prompt's text before it is loaded or run (ADR 0213). */
export const unaccepted = (prompt: AiPrompt) => prompt.acceptance === "new" || prompt.acceptance === "changed";

export const readAcceptance = (path: string) => call(aiApi.GET("/api/ai/prompts/acceptance", { params: { query: { path } } }));

/** Accepts `text`, the prompt's note as it was shown; refused with 409 if another is stored by now. */
export const acceptPrompt = (path: string, text: string) => call(aiApi.POST("/api/ai/prompts/accept", { body: { path, text } }));

/** The notes the note at `path` links to, read anew each time they are asked for: what is shown is what goes out. */
export const useLinks = (path: string, version: string | undefined, enabled: boolean) =>
  useQuery({
    queryKey: ["aiLinks", path, version],
    queryFn: () => call(aiApi.GET("/api/ai/links", { params: { query: { vault: vaultOf(path), path: inVault(path), version: version! } } })),
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
    retry: false,
    enabled: enabled && version !== undefined,
  });

/** The notes `vault`'s glossary and fixed translations come from, for the studio's Glossary tab. */
export const useGlossarySources = (vault: string) =>
  useQuery({ queryKey: ["aiGlossary", vault], queryFn: () => call(aiApi.GET("/api/ai/glossary", { params: { query: { vault } } })), staleTime: 60_000 });

/** Saves a key for `provider`; the server checks it with the provider first and refuses one it won't take. */
export function useSaveAiKey() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ provider, key }: { provider: string; key: string }) => call(aiApi.PUT("/api/ai/keys/{provider}", { params: { path: { provider } }, body: { key } })),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["aiPrompts"] });
      return queryClient.invalidateQueries({ queryKey: ["ai"] });
    },
  });
}

export function useRemoveAiKey() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (provider: string) => call(aiApi.DELETE("/api/ai/keys/{provider}", { params: { path: { provider } } })),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["aiPrompts"] });
      return queryClient.invalidateQueries({ queryKey: ["ai"] });
    },
  });
}

/**
 * Saves the pins, the upstreams' order and switches, or the personal glossary, each replaced whole, or forgets
 * remembered levels. What a level resolves to is the server's to say: the view is asked again, a vault's too.
 */
export function useSaveAiSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: AiSettingsBody) => call(aiApi.PUT("/api/ai/settings", { body })),
    onSuccess: (_, { forget, pins, upstreams, glossary }) => {
      queryClient.setQueryData<AiInfo | null>(["ai"], (info) => {
        if (!info) return info;
        const remembered = { ...info.remembered };
        for (const key of forget ?? []) delete remembered[key];
        const connected = upstreams ? upstreams.flatMap((u) => info.connected.filter((c) => c.id === u.id).map((c) => ({ ...c, on: u.on }))) : info.connected;
        return { ...info, pins: pins ?? info.pins, connected, glossary: glossary ?? info.glossary, remembered };
      });
      void queryClient.invalidateQueries({ queryKey: ["aiPrompts"] });
      return queryClient.invalidateQueries({ queryKey: ["ai"] });
    },
  });
}

/**
 * `vault`'s AI setup for the person (§5, §6): its adult mark, their overrides and what each level resolves to there;
 * asked only while the server offers AI actions (`enabled`). Kept a minute, as its owner may change it elsewhere: changes
 * from here, or to the base configuration (which invalidates every `["ai", …]` query), ask again at once.
 */
export const useAiVault = (vault: string, enabled = true) =>
  useQuery({
    queryKey: ["ai", "vault", vault],
    queryFn: () => call(aiApi.GET("/api/ai/vaults/{vault}", { params: { path: { vault } } })),
    staleTime: 60_000,
    retry: false,
    enabled,
  });

/** Marks `vault` adult or not or limits its AI actions (its owner only), or saves the person's overrides there, replaced whole. */
export function useSaveAiVault(vault: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: VaultBody) => call(aiApi.PUT("/api/ai/vaults/{vault}", { params: { path: { vault } }, body })),
    onSuccess: (_, body) => {
      const { policy, ...rest } = body;
      queryClient.setQueryData<AiVault>(["ai", "vault", vault], (view) => view && { ...view, ...rest, ...(policy && { policy: { providers: policy.providers, makers: policy.makers } }) });
      // The prompts carry what they resolve to under their own vault's rules.
      void queryClient.invalidateQueries({ queryKey: ["aiPrompts"] });
      return queryClient.invalidateQueries({ queryKey: ["ai", "vault", vault] });
    },
    // Refused as changed elsewhere, or its outcome unknown: shown as it is now.
    onError: () => queryClient.invalidateQueries({ queryKey: ["ai", "vault", vault] }),
  });
}

const levelSet = new Set<string>(levels);
const modeSet = new Set<string>(modes);
const stops = new Set(["end_turn", "max_tokens", "refusal"]);
const kinds = new Set(["key", "rate", "too-long", "unavailable", "timeout", "no-pictures"]);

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
      // A model that takes no effort has none; a server before upstreams named none.
      return text(f.level) && levelSet.has(f.level as string) && text(f.model) && text(f.mode) && modeSet.has(f.mode as string)
        ? {
            t: "start",
            level: f.level as AiLevel,
            model: f.model as string,
            upstream: text(f.upstream) ? (f.upstream as string) : null,
            effort: text(f.effort) ? (f.effort as string) : null,
            mode: f.mode as AiMode,
            ...(text(f.name) ? { name: f.name as string } : {}),
          }
        : null;
    case "thinking":
      return { t: "thinking", n: Number(f.n) || 0 };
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

/** The lines of an NDJSON stream as they arrive: a line may come split over chunks, and a chunk hold several. */
export async function* readLines(stream: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let rest = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      rest += done ? decoder.decode() : decoder.decode(value, { stream: true });
      const lines = rest.split("\n");
      rest = done ? "" : lines.pop()!;
      for (const line of lines) if (line.trim()) yield line;
      if (done) return;
    }
  } finally {
    // Left early (a stop, an error frame): the answer is closed, which cancels the run on the server.
    void reader.cancel().catch(() => {});
  }
}

export async function* readFrames(stream: ReadableStream<Uint8Array>): AsyncGenerator<Frame> {
  for await (const line of readLines(stream)) {
    const frame = frameOf(line);
    if (frame) yield frame;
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

/** Starts the description of a picture and yields its frames, as `runAction` does. */
export async function* describePicture(body: DescribeBody, signal: AbortSignal): AsyncGenerator<Frame> {
  const stream = await call(aiApi.POST("/api/ai/describe", { body, parseAs: "stream", signal }));
  if (stream instanceof ReadableStream) yield* readFrames(stream as ReadableStream<Uint8Array>);
}
