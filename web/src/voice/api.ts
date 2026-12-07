// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQuery } from "@tanstack/react-query";
import { api, call, HttpError } from "../api/client";
import type { components } from "../api/schema";
import { useDeviceState } from "../queries/deviceState";

export type VoiceInfo = components["schemas"]["VoiceInfo"];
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
        return await call(api.GET("/api/voice"));
      } catch (e) {
        if (e instanceof HttpError && e.status === 404) return null;
        throw e;
      }
    },
    staleTime: Infinity,
    retry: false,
  });

/** Voice is offered and this person has a key to use: the buttons show. */
export function useVoiceReady(): VoiceInfo | null {
  const { data } = useVoice();
  return data?.ready ? data : null;
}

/** A single-use token for one dictation socket, minted by the server with the key in force, and its session's length. */
export const mintDictationToken = (): Promise<components["schemas"]["VoiceToken"]> => call(api.POST("/api/voice/token", { body: { kind: "dictation" } }));

/** The voices of the account whose key is in force, its own first, without those the juvenile-voice rule hides; and how many it hid. */
export const useVoices = (enabled: boolean) =>
  useQuery({ queryKey: ["voice", "voices"], queryFn: () => call(api.GET("/api/voice/voices")), staleTime: 10 * 60_000, enabled, retry: false });

/** The voice chosen on this device; null for the server's default (`defaultVoice`, else the account's first premade one). */
export const useChosenVoice = () => useDeviceState<string | null>("voice:voice", null);

/** The voice to read with: the one chosen here, else the operator's default, else the first premade voice. */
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
