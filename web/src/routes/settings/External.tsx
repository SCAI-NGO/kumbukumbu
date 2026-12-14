// SPDX-License-Identifier: AGPL-3.0-or-later
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { useAi } from "../../ai/api";
import { useByok } from "../../api/notes";
import { useVoice } from "../../voice/api";
import { useCurlEnabled } from "../MayFetch";
import ByokSection from "./ByokSection";
import Fetching from "./Fetching";
import LlmSection from "./LlmSection";
import RouteTabs, { type RouteTab } from "./RouteTabs";
import VoiceSection from "./VoiceSection";

const semanticSearch = (t: TFunction): RouteTab => ({ id: "semantic-search", label: t("settings.external.semanticSearch"), panel: () => <ByokSection /> });
const voice = (t: TFunction): RouteTab => ({ id: "voice", label: t("settings.external.voice"), panel: () => <VoiceSection /> });
const llm = (t: TFunction): RouteTab => ({ id: "llm", label: t("ai.settings.tab"), panel: () => <LlmSection /> });
const webFetching = (t: TFunction): RouteTab => ({ id: "web-fetching", label: t("settings.external.webFetching"), panel: () => <Fetching /> });

/**
 * The services outside this server (UX package spec §11.8), a tab each where the server offers it: semantic search with
 * a TensorX key of one's own or the server's, voice (dictation and reading aloud with ElevenLabs), and fetching from the
 * web, the former Settings › Fetching; and a language model for AI actions with a key of one's own (AI actions spec §9).
 */
export default function External() {
  const { t } = useTranslation();
  const byok = useByok();
  const offersVoice = useVoice();
  const fetching = useCurlEnabled();
  const ai = useAi();
  // Until the server says what it offers, no tab is chosen for an address without one.
  if (byok.isPending || offersVoice.isPending || ai.isPending) return <></>;
  // Her own key, or the server's key for her vaults (providers admin design §8); a saved key no longer offered stays
  // removable.
  const page = byok.data?.page;
  const searches = !!byok.data && (byok.data.offered || (page != null && (page.server.length > 0 || byok.data.keySaved)));
  const tabs = [...(searches ? [semanticSearch(t)] : []), ...(offersVoice.data ? [voice(t)] : []), ...(ai.data ? [llm(t)] : []), ...(fetching ? [webFetching(t)] : [])];
  if (tabs.length === 0) return <p className="text-text-body">{t("settings.external.none")}</p>;
  return <RouteTabs label={t("settings.tabs.external")} base="/settings/external" tabs={tabs} />;
}
