// SPDX-License-Identifier: AGPL-3.0-or-later
import { useParams } from "react-router-dom";
import { usePublishEnabled } from "../api/publications";
import { useMarketplaces } from "../api/skills";
import Installed from "../skills/Installed";
import Marketplaces from "../skills/Marketplaces";
import Shared from "../skills/Shared";
import Try from "../skills/Try";
import RouteTabs, { type RouteTab } from "./settings/RouteTabs";

const allTabs: readonly RouteTab[] = [
  { id: "installed", label: "Installed", panel: () => <Installed /> },
  { id: "try", label: "Try", panel: () => <Try /> },
  { id: "shared", label: "Shared", panel: () => <Shared /> },
  { id: "marketplaces", label: "Marketplaces", panel: () => <Marketplaces /> },
];

/** The user's skills, a tab each, the tab in the URL so it can be linked to and survives a reload. */
export default function Skills() {
  const { tab } = useParams();
  // Shared only where the server publishes; until the session says, the tab waits rather than flicker.
  const publishEnabled = usePublishEnabled();
  // Marketplaces likewise, where the admin switched them on.
  const marketplaces = useMarketplaces();
  const marketplacesEnabled = marketplaces.data?.enabled;
  const tabs = allTabs.filter((t) => (t.id !== "shared" || publishEnabled === true) && (t.id !== "marketplaces" || marketplacesEnabled === true));

  if ((tab === "shared" && publishEnabled === undefined) || (tab === "marketplaces" && marketplaces.isPending)) {
    return <p className="text-text-body">Loading…</p>;
  }
  return <RouteTabs label="Skills" base="/settings/skills" tabs={tabs} />;
}
