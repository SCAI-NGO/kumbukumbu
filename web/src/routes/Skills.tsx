// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from "react-i18next";
import { useParams } from "react-router-dom";
import { usePublishEnabled } from "../api/publications";
import { useMarketplaces } from "../api/skills";
import Installed from "../skills/Installed";
import Marketplaces from "../skills/Marketplaces";
import Shared from "../skills/Shared";
import Try from "../skills/Try";
import RouteTabs, { type RouteTab } from "./settings/RouteTabs";

// Each tab's label is routes.skills.<id>.
const allTabs: readonly Omit<RouteTab, "label">[] = [
  { id: "installed", panel: () => <Installed /> },
  { id: "try", panel: () => <Try /> },
  { id: "shared", panel: () => <Shared /> },
  { id: "marketplaces", panel: () => <Marketplaces /> },
];

/** The user's skills, a tab each, the tab in the URL so it can be linked to and survives a reload. */
export default function Skills() {
  const { t } = useTranslation();
  const { tab } = useParams();
  // Shared only where the server publishes; until the session says, the tab waits rather than flicker.
  const publishEnabled = usePublishEnabled();
  // Marketplaces likewise, where the admin switched them on.
  const marketplaces = useMarketplaces();
  const marketplacesEnabled = marketplaces.data?.enabled;
  const tabs = allTabs
    .filter((s) => (s.id !== "shared" || publishEnabled === true) && (s.id !== "marketplaces" || marketplacesEnabled === true))
    .map((s) => ({ ...s, label: t(`routes.skills.${s.id as "installed"}`) }));

  if ((tab === "shared" && publishEnabled === undefined) || (tab === "marketplaces" && marketplaces.isPending)) {
    return <p className="text-text-body">{t("common.loading")}</p>;
  }
  return <RouteTabs label={t("routes.skills.label")} base="/settings/skills" tabs={tabs} />;
}
