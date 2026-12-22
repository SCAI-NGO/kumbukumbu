// SPDX-License-Identifier: AGPL-3.0-or-later
// Admin › External providers (providers admin design §2–§5, §10): the connections, the capabilities' settings and a
// person's picks and budgets. The types are written here by hand, as AI actions' are (ai/api.ts): schema.d.ts is
// generated from a running server and isn't regenerated for these few endpoints.
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { Client } from "openapi-fetch";
import { api, call } from "../api/client";

export type Capability = "embeddings" | "read" | "dictate" | "llm";
export type Serves = "off" | "all" | "pick";

/** In the page's order (spec §2.1). */
export const capabilities: readonly Capability[] = ["embeddings", "read", "dictate", "llm"];
export const priceGroups = ["almost-free", "cheap", "low", "medium", "high", "frontier"] as const;
export type PriceGroup = (typeof priceGroups)[number];

/** A provider type the admin can add; `endpoint`: an address the admin runs, no key a person could bring; `ownKeys`: the
 * capabilities people may bring a key of their own for (semantic search on TensorX alone). */
export interface ProviderType {
  id: string;
  name: string;
  keyUrl: string;
  capabilities: Capability[];
  endpoint: boolean;
  ownKeys: Capability[];
}

/** What one connection does for one capability; `serves` is always "off" without a sealing key. */
export interface ProviderRow {
  serves: Serves;
  own: boolean;
  keyLast4: string | null;
  keyUnopenable: boolean;
}

export interface ProviderConnection {
  id: string;
  type: string;
  label: string;
  endpoint: string | null;
  keyLast4: string | null;
  keyUnopenable: boolean;
  rows: Partial<Record<Capability, ProviderRow>>;
  /** An Ollama connection's semantic search: the Qwen3-Embedding size and how long the model stays loaded (0: not kept). */
  ollama: { model: string; keepAliveMinutes: number } | null;
}

/** The Qwen3-Embedding sizes an Ollama connection may embed with. */
export const ollamaModels = ["0.6b", "4b", "8b"] as const;

/** The regions an ElevenLabs key may belong to; the hosts stay in the server's code. */
export const voiceRegions = ["default", "us", "eu", "in", "sg"] as const;

/** The voice settings: region and zero retention, shared by reading aloud and dictation (the code's where none is set);
 * the model the admin chose, null while calls follow the code's `defaultModel`; the default voice, reading aloud's only. */
export interface VoiceSettings {
  region: string;
  zeroRetention: boolean;
  model: string | null;
  defaultVoice: string | null;
  defaultModel: string;
}

/** A capability's settings, each null without a sealing key; budgets in the capability's unit, null for no limit. */
export interface CapabilitySettings {
  defaultConnection: string | null;
  personBudget: number | null;
  poolBudget: number | null;
  maxGroup: PriceGroup | null;
  poolUsed: number;
  /** For llm with a sealing key: the curated models of each price group, by name. */
  groups: Record<PriceGroup, string[]> | null;
  /** For read and dictate, with or without a sealing key. */
  voice: VoiceSettings | null;
  /** For embeddings only: the provider type of the default `.env` had, which vaults that never chose run on until the
   * admin names a default connection. */
  legacyDefault?: string | null;
  /** For embeddings only: how many tokens a person's notes may cost per minute, null for no limit; and whether a budget
   * that is used up pauses indexing, rather than only warning. */
  tokensPerMinute?: number | null;
  pauseOverBudget?: boolean;
}

export interface ProvidersAdmin {
  sealing: boolean;
  keysUnopenable: boolean;
  types: ProviderType[];
  connections: ProviderConnection[];
  capabilities: Record<Capability, CapabilitySettings>;
  /** Per capability, what the environment set it up with (spec §4), or null where the page decides. */
  locked: Partial<Record<Capability, string | null>>;
}

/** A person's settings: the capabilities she is picked for, and her own budgets (−1: no limit). */
export interface UserProviders {
  picks: Capability[];
  budgets: Partial<Record<Capability, number>>;
}

/** The voice settings as saved: a model left null follows the code's default; a default voice only for read. */
export type VoiceBody = Omit<VoiceSettings, "defaultModel">;
export type CapabilityBody = Pick<CapabilitySettings, "defaultConnection" | "personBudget" | "poolBudget" | "maxGroup" | "tokensPerMinute" | "pauseOverBudget">;
export type ConnectionChange = {
  label?: string;
  order?: number;
  rows?: Partial<Record<Capability, { serves?: Serves; own?: boolean }>>;
  ollamaModel?: string;
  keepAliveMinutes?: number;
};

type Answer<T> = { headers: Record<string, unknown>; content: { "application/json": T } };
type NoContent = { headers: Record<string, unknown>; content?: never };
type Refused = Answer<{ error: string }>;
type NoParameters = { query?: never; header?: never; path?: never; cookie?: never };
type IdParameter = { query?: never; header?: never; path: { id: string }; cookie?: never };
type RowParameter = { query?: never; header?: never; path: { id: string; cap: string }; cookie?: never };
type CapParameter = { query?: never; header?: never; path: { cap: string }; cookie?: never };
type Responses<Ok> = { 200: Ok; 201: Ok; 204: NoContent; default: Refused };
type Operation<P, Body, Ok> = { parameters: P; requestBody: { content: { "application/json": Body } }; responses: Responses<Ok> };
type Bodiless<P, Ok> = { parameters: P; requestBody?: never; responses: Responses<Ok> };

interface ProvidersPaths {
  "/api/admin/providers": { parameters: NoParameters; get: Bodiless<NoParameters, Answer<ProvidersAdmin>> };
  "/api/admin/providers/connections": {
    parameters: NoParameters;
    post: Operation<NoParameters, { type: string; label: string; endpoint?: string }, Answer<ProviderConnection>>;
  };
  "/api/admin/providers/connections/{id}": {
    parameters: IdParameter;
    patch: Operation<IdParameter, ConnectionChange, NoContent>;
    delete: Bodiless<IdParameter, NoContent>;
  };
  "/api/admin/providers/connections/{id}/key": {
    parameters: IdParameter;
    put: Operation<IdParameter, { key: string }, NoContent>;
    delete: Bodiless<IdParameter, NoContent>;
  };
  "/api/admin/providers/connections/{id}/rows/{cap}/key": {
    parameters: RowParameter;
    put: Operation<RowParameter, { key: string }, NoContent>;
    delete: Bodiless<RowParameter, NoContent>;
  };
  "/api/admin/providers/capabilities/{cap}": { parameters: CapParameter; put: Operation<CapParameter, CapabilityBody, NoContent> };
  "/api/admin/providers/capabilities/{cap}/voice": { parameters: CapParameter; put: Operation<CapParameter, VoiceBody, NoContent> };
  "/api/admin/providers/users/{id}": {
    parameters: IdParameter;
    get: Bodiless<IdParameter, Answer<UserProviders>>;
    put: Operation<IdParameter, { picks?: Capability[]; budgets?: Partial<Record<Capability, number | null>> }, NoContent>;
  };
}

// The app's client, with its middleware: the password window asks and repeats for the guarded writes.
const providersApi = api as unknown as Client<ProvidersPaths>;

const key = ["admin", "providers"] as const;

export const useProvidersAdmin = (enabled = true) =>
  useQuery({ queryKey: key, queryFn: () => call(providersApi.GET("/api/admin/providers")), enabled });

/** What the admin's own use follows: the voice info (voice/api.ts), not the list of voices beneath it, the search by
 * meaning providers and own key her vaults are offered (api/notes.ts), and AI actions with every vault's levels (ai/api.ts),
 * which are kept for the session and would otherwise wait for a reload. */
const invalidateOwnUse = (queryClient: QueryClient) =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: ["ai"] }),
    queryClient.invalidateQueries({ queryKey: ["voice"], exact: true }),
    queryClient.invalidateQueries({ queryKey: ["embeddings"] }),
    queryClient.invalidateQueries({ queryKey: ["byok"] }),
  ]);

/** A write of the page; the view is asked again after it, as what serves is the server's to say, and so is what the
 * admin's own buttons and vaults are offered. */
function useWrite<V, R>(write: (variables: V) => Promise<R>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: write,
    onSuccess: () => Promise.all([queryClient.invalidateQueries({ queryKey: key }), invalidateOwnUse(queryClient)]),
  });
}

export const useAddConnection = () =>
  useWrite((body: { type: string; label: string; endpoint?: string }) => call(providersApi.POST("/api/admin/providers/connections", { body })));

export const useChangeConnection = () =>
  useWrite(({ id, change }: { id: string; change: ConnectionChange }) =>
    call(providersApi.PATCH("/api/admin/providers/connections/{id}", { params: { path: { id } }, body: change })),
  );

export const useRemoveConnection = () =>
  useWrite((id: string) => call(providersApi.DELETE("/api/admin/providers/connections/{id}", { params: { path: { id } } })));

/** Saves the connection's key, or with `cap` the row's own; the server checks it with the provider first. */
export const useSaveProviderKey = () =>
  useWrite(({ id, cap, key }: { id: string; cap?: Capability; key: string }) =>
    call(
      cap
        ? providersApi.PUT("/api/admin/providers/connections/{id}/rows/{cap}/key", { params: { path: { id, cap } }, body: { key } })
        : providersApi.PUT("/api/admin/providers/connections/{id}/key", { params: { path: { id } }, body: { key } }),
    ),
  );

export const useRemoveProviderKey = () =>
  useWrite(({ id, cap }: { id: string; cap?: Capability }) =>
    call(
      cap
        ? providersApi.DELETE("/api/admin/providers/connections/{id}/rows/{cap}/key", { params: { path: { id, cap } } })
        : providersApi.DELETE("/api/admin/providers/connections/{id}/key", { params: { path: { id } } }),
    ),
  );

/** Replaces the capability's settings whole: a field sent as null is cleared. */
export const useSaveCapability = () =>
  useWrite(({ cap, body }: { cap: Capability; body: CapabilityBody }) =>
    call(providersApi.PUT("/api/admin/providers/capabilities/{cap}", { params: { path: { cap } }, body })),
  );

/** Replaces the voice settings of read or dictate; region and zero retention go to both, a model left null to the code's default. */
export const useSaveVoiceSettings = () =>
  useWrite(({ cap, body }: { cap: "read" | "dictate"; body: VoiceBody }) =>
    call(providersApi.PUT("/api/admin/providers/capabilities/{cap}/voice", { params: { path: { cap } }, body })),
  );

export const useUserProviders = (id: string) =>
  useQuery({ queryKey: ["admin", "providers", "users", id], queryFn: () => call(providersApi.GET("/api/admin/providers/users/{id}", { params: { path: { id } } })) });

/** A person's picks (replacing the list) and budgets (null: the capability's default, −1: no limit). */
export function useSaveUserProviders(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { picks?: Capability[]; budgets?: Partial<Record<Capability, number | null>> }) =>
      call(providersApi.PUT("/api/admin/providers/users/{id}", { params: { path: { id } }, body })),
    // The admin may pick herself, and her own voice buttons and vaults follow.
    onSuccess: () =>
      Promise.all([queryClient.invalidateQueries({ queryKey: ["admin", "providers", "users", id] }), invalidateOwnUse(queryClient)]),
  });
}
