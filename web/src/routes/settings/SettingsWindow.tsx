// SPDX-License-Identifier: AGPL-3.0-or-later
import { useByok } from "../../api/notes";
import { Outlet, useLocation } from "react-router-dom";
import NeedsConnection from "../../offline/NeedsConnection";
import TabbedWindow from "../../windows/TabbedWindow";
import type { NavEntry } from "../../windows/WindowNav";
import { useIsAdmin } from "../admin/AdminOnly";
import { useCurlEnabled } from "../MayFetch";

/**
 * The maintainer's order (windows design, "Settings"; UX package spec §11.1): Kumbu² is built around agents, so Access
 * stands high, Skills close by. Every setting belongs to a vault, this device or the account. Admin is configuration of
 * the whole server, so it lives here too, before About; in the warning colour, so that its territory shows at a glance.
 */
const entries: NavEntry[] = [
  { to: "/settings/appearance", label: "Appearance", match: "/settings/appearance" },
  { to: "/settings/editor", label: "Editor", match: "/settings/editor" },
  { to: "/settings/vaults", label: "Vaults", match: "/settings/vaults" },
  { to: "/settings/this-device/overview", label: "This device", match: "/settings/this-device" },
  { to: "/settings/access/keys", label: "Access", match: "/settings/access" },
  { to: "/settings/skills/installed", label: "Skills", match: "/settings/skills" },
  { to: "/settings/calendar", label: "Calendar", match: "/settings/calendar" },
  { to: "/settings/external", label: "External", match: "/settings/external" },
  { to: "/settings/account/sign-in", label: "Account", match: "/settings/account" },
  { to: "/settings/admin/users", label: "Admin", match: "/settings/admin", tone: "admin" },
  { to: "/settings/about", label: "About", match: "/settings/about" },
];

/**
 * The settings. External holds the services outside this server: semantic search with a key of one's own, and fetching
 * from the web; where the server offers neither, the entry goes. Admin is for admins only.
 */
export default function SettingsWindow() {
  const byok = useByok().data?.offered === true;
  const fetching = useCurlEnabled();
  const admin = useIsAdmin() === true;
  const { pathname } = useLocation();
  const shown = entries.filter((e) => (e.match !== "/settings/external" || byok || fetching) && (e.match !== "/settings/admin" || admin));
  return (
    <TabbedWindow title="Settings" entries={shown}>
      {/* Offline, This device is the one page that works (offline mode design §3a). */}
      {pathname.startsWith("/settings/this-device") ? (
        <Outlet />
      ) : (
        <NeedsConnection sentence="These settings need a connection. They're back when you are.">
          <Outlet />
        </NeedsConnection>
      )}
    </TabbedWindow>
  );
}
