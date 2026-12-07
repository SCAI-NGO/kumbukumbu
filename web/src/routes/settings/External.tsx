// SPDX-License-Identifier: AGPL-3.0-or-later
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { useByok } from "../../api/notes";
import { useVoice } from "../../voice/api";
import { useCurlEnabled } from "../MayFetch";
import ByokSection from "./ByokSection";
import Fetching from "./Fetching";
import RouteTabs, { type RouteTab } from "./RouteTabs";
import VoiceSection from "./VoiceSection";

const semanticSearch = (t: TFunction): RouteTab => ({ id: "semantic-search", label: t("settings.external.semanticSearch"), panel: () => <ByokSection /> });
const voice = (t: TFunction): RouteTab => ({ id: "voice", label: t("settings.external.voice"), panel: () => <VoiceSection /> });
const webFetching = (t: TFunction): RouteTab => ({ id: "web-fetching", label: t("settings.external.webFetching"), panel: () => <Fetching /> });

/**
 * The services outside this server (UX package spec §11.8), a tab each where the server offers it: semantic search with
 * a TensorX key of one's own, voice (dictation and reading aloud with ElevenLabs), and fetching from the web, the former
 * Settings › Fetching.
 */
export default function External() {
  const { t } = useTranslation();
  const byok = useByok();
  const offersVoice = useVoice();
  const fetching = useCurlEnabled();
  // Until the server says what it offers, no tab is chosen for an address without one.
  if (byok.isPending || offersVoice.isPending) return <></>;
  const tabs = [...(byok.data?.offered ? [semanticSearch(t)] : []), ...(offersVoice.data ? [voice(t)] : []), ...(fetching ? [webFetching(t)] : [])];
  if (tabs.length === 0) return <p className="text-text-body">{t("settings.external.none")}</p>;
  return <RouteTabs label={t("settings.tabs.external")} base="/settings/external" tabs={tabs} />;
}
