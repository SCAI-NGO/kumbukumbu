// SPDX-License-Identifier: AGPL-3.0-or-later
import { useByok } from "../../api/notes";
import { Outlet, useLocation } from "react-router-dom";
import NeedsConnection from "../../offline/NeedsConnection";
import TabbedWindow from "../../windows/TabbedWindow";
import type { NavEntry } from "../../windows/WindowNav";
import { useIsAdmin } from "../admin/AdminOnly";
import { useCurlEnabled } from "../MayFetch";

/**
 * The maintainer's order (windows design, "Settings"): Kumbu² is built around agents, so Access stands high, Skills close by.
 * Admin is configuration of the whole server, so it lives here too, before About; in the warning colour, so that its
 * territory shows at a glance.
 */
const entries: NavEntry[] = [
  { to: "/settings/appearance", label: "Appearance", match: "/settings/appearance" },
  { to: "/settings/vaults", label: "Vaults", match: "/settings/vaults" },
  { to: "/settings/offline", label: "Offline", match: "/settings/offline" },
  { to: "/settings/access/keys", label: "Access", match: "/settings/access" },
  { to: "/settings/skills/installed", label: "Skills", match: "/settings/skills" },
  { to: "/settings/calendar", label: "Calendar", match: "/settings/calendar" },
  { to: "/settings/external", label: "External", match: "/settings/external" },
  { to: "/settings/fetching", label: "Fetching", match: "/settings/fetching" },
  { to: "/settings/security", label: "Security", match: "/settings/security" },
  { to: "/settings/data", label: "Your data", match: "/settings/data" },
  { to: "/settings/admin/users", label: "Admin", match: "/settings/admin", tone: "admin" },
  { to: "/settings/about", label: "About", match: "/settings/about" },
];

/**
 * The settings. External holds the services this server lets a person bring along; where it offers none, the entry goes.
 * Fetching is there only where the server fetches from the web. Admin is for admins only.
 */
export default function SettingsWindow() {
  const external = useByok().data?.offered === true;
  const fetching = useCurlEnabled();
  const admin = useIsAdmin() === true;
  const { pathname } = useLocation();
  const shown = entries.filter((e) => (e.match !== "/settings/external" || external) && (e.match !== "/settings/fetching" || fetching) && (e.match !== "/settings/admin" || admin));
  return (
    <TabbedWindow title="Settings" entries={shown}>
      {/* Offline, Offline itself is the one page that works (offline mode design §3a). */}
      {pathname.startsWith("/settings/offline") ? (
        <Outlet />
      ) : (
        <NeedsConnection sentence="These settings need a connection. They're back when you are.">
          <Outlet />
        </NeedsConnection>
      )}
    </TabbedWindow>
  );
}
