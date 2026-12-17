// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from "react-i18next";
import { useDrivesAllowed } from "../../api/drives";
import { useWikipediaAccount } from "../../wikipedia/api";
import { useZoteroAccount } from "../../zotero/api";
import { useCurlEnabled } from "../MayFetch";
import Fetching from "./Fetching";
import RouteTabs, { type RouteTab } from "./RouteTabs";
import Wikipedia from "./Wikipedia";
import Zotero from "./Zotero";

/**
 * Settings › Data sources (settings window tidy-up spec §2): where knowledge comes in from, a tab each where the server
 * offers it: Wikipedia articles and Zotero items as external notes, and the sites her agents may fetch from. Drives are
 * vaults of their own, added from the vault switcher; a line says so where her admin allows them.
 */
export default function DataSources() {
  const { t } = useTranslation();
  const wikipedia = useWikipediaAccount();
  const zotero = useZoteroAccount();
  const fetching = useCurlEnabled();
  const drives = useDrivesAllowed().data === true;
  // Until the server says what it offers, no tab is chosen for an address without one.
  if (wikipedia.isPending || zotero.isPending) return <></>;
  const tabs: RouteTab[] = [
    ...(wikipedia.data?.offered ? [{ id: "wikipedia", label: t("settings.dataSources.wikipedia"), panel: () => <Wikipedia /> }] : []),
    // Switched off, a key she stored can still be forgotten there.
    ...(zotero.data?.offered || zotero.data?.connected ? [{ id: "zotero", label: t("settings.dataSources.zotero"), panel: () => <Zotero /> }] : []),
    ...(fetching ? [{ id: "web-fetching", label: t("settings.dataSources.webFetching"), panel: () => <Fetching /> }] : []),
  ];
  if (tabs.length === 0) return <p className="text-text-body">{t("settings.dataSources.none")}</p>;
  return (
    <>
      <p className="text-text-body">{t("settings.dataSources.lead")}</p>
      <RouteTabs label={t("settings.tabs.dataSources")} base="/settings/data-sources" tabs={tabs} />
      {drives && <p className="text-sm text-muted">{t("settings.dataSources.drives")}</p>}
    </>
  );
}
