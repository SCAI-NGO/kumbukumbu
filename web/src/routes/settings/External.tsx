// SPDX-License-Identifier: AGPL-3.0-or-later
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { useAi } from "../../ai/api";
import { offersSemanticSearch, useByok } from "../../api/notes";
import { useVoice } from "../../voice/api";
import { useZoteroAccount } from "../../zotero/api";
import { useCurlEnabled } from "../MayFetch";
import ByokSection from "./ByokSection";
import Fetching from "./Fetching";
import LlmSection from "./LlmSection";
import RouteTabs, { type RouteTab } from "./RouteTabs";
import VoiceSection from "./VoiceSection";
import Zotero from "./Zotero";

const semanticSearch = (t: TFunction): RouteTab => ({ id: "semantic-search", label: t("settings.external.semanticSearch"), panel: () => <ByokSection /> });
const voice = (t: TFunction): RouteTab => ({ id: "voice", label: t("settings.external.voice"), panel: () => <VoiceSection /> });
const llm = (t: TFunction): RouteTab => ({ id: "llm", label: t("ai.settings.tab"), panel: () => <LlmSection /> });
const webFetching = (t: TFunction): RouteTab => ({ id: "web-fetching", label: t("settings.external.webFetching"), panel: () => <Fetching /> });
const zotero = (t: TFunction): RouteTab => ({ id: "zotero", label: t("settings.external.zotero"), panel: () => <Zotero /> });

/**
 * The services outside this server (UX package spec §11.8), a tab each where the server offers it: semantic search with
 * a TensorX key of one's own or the server's, voice (dictation and reading aloud with ElevenLabs), and fetching from the
 * web, the former Settings › Fetching; a language model for AI actions with a key of one's own (AI actions spec §9); and
 * Zotero (Zotero items design §5.1).
 */
export default function External() {
  const { t } = useTranslation();
  const byok = useByok();
  const offersVoice = useVoice();
  const fetching = useCurlEnabled();
  const ai = useAi();
  const offersZotero = useZoteroAccount();
  // Until the server says what it offers, no tab is chosen for an address without one.
  if (byok.isPending || offersVoice.isPending || ai.isPending || offersZotero.isPending) return <></>;
  const tabs = [...(offersSemanticSearch(byok.data) ? [semanticSearch(t)] : []), ...(offersVoice.data ? [voice(t)] : []), ...(ai.data ? [llm(t)] : []), ...(fetching ? [webFetching(t)] : []), ...(offersZotero.data?.offered || offersZotero.data?.connected ? [zotero(t)] : [])];
  if (tabs.length === 0) return <p className="text-text-body">{t("settings.external.none")}</p>;
  return <RouteTabs label={t("settings.tabs.external")} base="/settings/external" tabs={tabs} />;
}
