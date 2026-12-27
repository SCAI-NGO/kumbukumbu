// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQuery } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { api, call, HttpError } from "../api/client";
import type { components } from "../api/schema";
import { sendSetting } from "../settings/account";

/** What the admin's page gives this person for one capability: a server key serves them (with this month's use, in characters for `read`, whole minutes for `dictate`; `allowed` null: no limit), and/or they may bring their own. */
export type VoiceCapability = { server: boolean; own: boolean; used: number | null; allowed: number | null };
export type VoicePage = { read: VoiceCapability; dictate: VoiceCapability };
/** `read` and `dictate`: which of the two this person may use; `page`: the admin's view of them, null on a server with `KUMBU_VOICE` (today's screen); `askRead`, `askDictate`: she is told of ElevenLabs before the first use, as the key is the server's (ADR 0228; none from a server without it). */
export type VoiceInfo = components["schemas"]["VoiceInfo"] & { read: boolean; dictate: boolean; page: VoicePage | null; askRead?: boolean; askDictate?: boolean };
export type Voice = components["schemas"]["VoiceView"];
export type VoiceUsage = components["schemas"]["VoiceUsageView"];

/**
 * Voice as this server offers it (voice spec, ADR 0099); null while it doesn't (404: switched off, or without a key
 * anyone could use), and then nothing of voice shows. Asked once a session: the operator's settings change only with a
 * restart, and saving or removing one's own key sets the answer.
 */
export const useVoice = () =>
  useQuery({
    queryKey: ["voice"],
    queryFn: async (): Promise<VoiceInfo | null> => {
      try {
        // `schema.d.ts` lacks all from `read` on; they are typed by hand above.
        return (await call(api.GET("/api/voice"))) as VoiceInfo;
      } catch (e) {
        if (e instanceof HttpError && e.status === 404) return null;
        throw e;
      }
    },
    staleTime: Infinity,
    retry: false,
  });

/** Voice is offered and this person has a key to use for `capability`: its buttons show. */
export function useVoiceReady(capability: "read" | "dictate"): VoiceInfo | null {
  const { data } = useVoice();
  return data?.ready && data[capability] ? data : null;
}

/** A single-use token for one dictation socket, minted by the server with the key in force, and its session's length. */
export const mintDictationToken = (): Promise<components["schemas"]["VoiceToken"]> => call(api.POST("/api/voice/token", { body: { kind: "dictation" } }));

/** The voices of the account whose key is in force, its own first, without those the juvenile-voice rule hides; and how many it hid. */
export const useVoices = (enabled: boolean) =>
  useQuery({ queryKey: ["voice", "voices"], queryFn: () => call(api.GET("/api/voice/voices")), staleTime: 10 * 60_000, enabled, retry: false });

/** Where the device keeps its copy of the voice chosen, under the key it had as a choice of this device only. */
const voiceKey = "kumbu.query.voice:voice";
const voiceListeners = new Set<() => void>();
/** Without storage (a private window): the choice lasts as long as the page. */
let voiceInPage: string | null = null;

/** The voice chosen, as this browser keeps it; null for the server's default. */
export function storedVoice(): string | null {
  try {
    const raw = localStorage.getItem(voiceKey);
    if (raw === null) return null;
    const voice = JSON.parse(raw) as unknown;
    return typeof voice === "string" ? voice : null;
  } catch {
    return voiceInPage;
  }
}

/** Keeps `voice` as this browser's copy, without sending it: the account's choice. */
export function keepVoice(voice: string | null) {
  voiceInPage = voice;
  try {
    if (voice === null) localStorage.removeItem(voiceKey);
    else localStorage.setItem(voiceKey, JSON.stringify(voice));
  } catch {
    // Kept for this page only.
  }
  voiceListeners.forEach((l) => l());
}

const onVoice = (l: () => void) => {
  voiceListeners.add(l);
  return () => voiceListeners.delete(l);
};

/**
 * The voice chosen, on every device the person signs in to (settings/account.ts); null for the server's default
 * (`defaultVoice`, else the account's first premade one).
 */
export function useChosenVoice(): [string | null, (voice: string | null) => void] {
  const voice = useSyncExternalStore(onVoice, storedVoice);
  const choose = (next: string | null) => {
    keepVoice(next);
    sendSetting({ voice: next });
  };
  return [voice, choose];
}

/** The voice to read with: the one chosen, else the operator's default, else the first premade voice. */
export function voiceToUse(info: VoiceInfo, chosen: string | null, voices: Voice[] | undefined): string | null {
  // Only a voice of the filtered list: the server refuses any other anyway (juvenile-voice rule).
  if (chosen && (!voices || voices.some((v) => v.id === chosen))) return chosen;
  if (info.defaultVoice) return info.defaultVoice;
  return voices?.find((v) => v.category === "premade")?.id ?? voices?.[0]?.id ?? null;
}

/** The dictation socket's URL: the region's host, and zero retention where the operator asked for it. */
export function socketUrl(info: VoiceInfo, path: string, params: Record<string, string>): string {
  const query = new URLSearchParams(params);
  if (info.zeroRetention) query.set("enable_logging", "false");
  return `wss://${info.host}${path}?${query.toString()}`;
}
