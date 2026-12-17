// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from "react-i18next";
import { useAi } from "../../ai/api";
import { offersSemanticSearch, useByok } from "../../api/notes";
import { useVoice } from "../../voice/api";
import ByokSection from "./ByokSection";
import LlmSection from "./LlmSection";
import RouteTabs, { type RouteTab } from "./RouteTabs";
import VoiceSection from "./VoiceSection";

/**
 * Settings › Services (settings window tidy-up spec §2): the services outside this server that do work for her, a tab
 * each where the server offers it, in the order of Admin › External providers: a language model for AI actions with a
 * key of her own (AI actions spec §9), semantic search with a TensorX key of her own or the server's, and voice
 * (dictation and reading aloud with ElevenLabs).
 */
export default function Services() {
  const { t } = useTranslation();
  const ai = useAi();
  const byok = useByok();
  const voice = useVoice();
  // Until the server says what it offers, no tab is chosen for an address without one.
  if (ai.isPending || byok.isPending || voice.isPending) return <></>;
  const tabs: RouteTab[] = [
    ...(ai.data ? [{ id: "ai-actions", label: t("settings.services.aiActions"), panel: () => <LlmSection /> }] : []),
    ...(offersSemanticSearch(byok.data) ? [{ id: "semantic-search", label: t("settings.services.semanticSearch"), panel: () => <ByokSection /> }] : []),
    ...(voice.data ? [{ id: "voice", label: t("settings.services.voice"), panel: () => <VoiceSection /> }] : []),
  ];
  if (tabs.length === 0) return <p className="text-text-body">{t("settings.services.none")}</p>;
  return (
    <>
      <p className="text-text-body">{t("settings.services.lead")}</p>
      <RouteTabs label={t("settings.tabs.services")} base="/settings/services" tabs={tabs} />
    </>
  );
}
